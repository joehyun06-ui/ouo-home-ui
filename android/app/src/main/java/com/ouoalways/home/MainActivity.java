package com.ouoalways.home;

import android.Manifest;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;

import org.json.JSONTokener;

public class MainActivity extends BridgeActivity {
    private static final int NOTIFICATION_PERMISSION_REQUEST = 4107;
    private static final String TOKEN_SCRIPT =
        "(function(){try{return localStorage.getItem('companion_secret')||'';}catch(e){return '';}})();";

    private final Handler handler = new Handler(Looper.getMainLooper());

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setForegroundState(true);
        AutonomousMessageJobService.schedulePeriodic(this);
        requestNotificationPermissionIfNeeded();
        handler.postDelayed(this::captureAccessToken, 1500L);
        handler.postDelayed(this::captureAccessToken, 4000L);
    }

    @Override
    protected void onResume() {
        super.onResume();
        setForegroundState(true);
        handler.postDelayed(this::captureAccessToken, 1000L);
    }

    @Override
    protected void onPause() {
        captureAccessToken();
        setForegroundState(false);
        AutonomousMessageJobService.scheduleImmediate(this);
        super.onPause();
    }

    private void requestNotificationPermissionIfNeeded() {
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
        ) {
            ActivityCompat.requestPermissions(
                this,
                new String[] { Manifest.permission.POST_NOTIFICATIONS },
                NOTIFICATION_PERMISSION_REQUEST
            );
        }
    }

    private void setForegroundState(boolean foreground) {
        getSharedPreferences(AutonomousMessageJobService.PREFS_NAME, MODE_PRIVATE)
            .edit()
            .putBoolean(AutonomousMessageJobService.KEY_APP_FOREGROUND, foreground)
            .apply();
    }

    private void captureAccessToken() {
        if (getBridge() == null || getBridge().getWebView() == null) {
            return;
        }

        getBridge().getWebView().evaluateJavascript(TOKEN_SCRIPT, rawValue -> {
            String token = decodeJavascriptString(rawValue).trim();
            if (token.isEmpty() || token.length() > 512) {
                return;
            }

            SharedPreferences prefs = getSharedPreferences(
                AutonomousMessageJobService.PREFS_NAME,
                MODE_PRIVATE
            );
            String previous = prefs.getString(AutonomousMessageJobService.KEY_ACCESS_TOKEN, "");
            if (!token.equals(previous)) {
                prefs.edit()
                    .putString(AutonomousMessageJobService.KEY_ACCESS_TOKEN, token)
                    .remove(AutonomousMessageJobService.KEY_LAST_NOTIFIED_ASSISTANT_ID)
                    .apply();
            }

            AutonomousMessageJobService.schedulePeriodic(this);
        });
    }

    private static String decodeJavascriptString(String rawValue) {
        if (rawValue == null || "null".equals(rawValue) || "undefined".equals(rawValue)) {
            return "";
        }
        try {
            Object decoded = new JSONTokener(rawValue).nextValue();
            return decoded instanceof String ? (String) decoded : "";
        } catch (Exception ignored) {
            return "";
        }
    }
}

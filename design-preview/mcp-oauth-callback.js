/* An authorization code is short-lived and never enters the PWA cache or logs
   created by application code. The original tab must own the random state. */
(() => {
  'use strict';
  const params=new URLSearchParams(location.search);
  history.replaceState(null,'',location.pathname);
  try {
    const pending=JSON.parse(sessionStorage.getItem('guiting_mcp_oauth_pending')||'null');
    if(!pending||pending.expires_at*1000<Date.now()||params.getAll('state').length!==1||params.get('state')!==pending.state)throw Error();
    const response={state:pending.state};
    for(const key of ['code','iss','error']){
      const values=params.getAll(key);if(values.length>1||values[0]?.length>8192)throw Error();
      if(values.length)response[key]=values[0];
    }
    if(('code' in response)===('error' in response))throw Error();
    sessionStorage.setItem('guiting_mcp_oauth_callback',JSON.stringify(response));
    location.replace('./?page=profile');
  }catch{
    document.querySelector('#status').textContent='授权未能返回原来的归汀窗口，或已过期。请回到归汀重新发起登录。';
  }
})();

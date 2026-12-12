// Isolated preview using the actual page and a local provider fixture, never live APIs.
const http=require("node:http");
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"..");
function createPreview({transform=(_pathname,content)=>content,failPaths=new Set(),fixture=true,nativeShell=false}={}){
  return http.createServer((req,res)=>{
    const pathname=new URL(req.url,"http://localhost").pathname;
    if(failPaths.has(pathname)){res.writeHead(503).end();return;}
    const file=pathname.endsWith("/")?pathname+"index.html":pathname;
    // The Android and historical-worker tests use their original packaged
    // shell under its original URLs. The web fixture uses the web entry.
    const packaged=nativeShell&&["/index.html","/sw.js"].includes(file);
    const target=path.resolve(root,packaged?"./android/web"+file:"."+file);
    if(!target.startsWith(root+path.sep)||pathname.startsWith("/android/web/")){res.writeHead(403).end();return;}
    try{
      let content=fs.readFileSync(target);
      if(fixture && path.extname(target)===".html")content=content.toString().replace("<head>","<head><script>"+fs.readFileSync(path.join(root,"tests/provider-fixture.js"),"utf8")+"</script>");
      content=transform(pathname,content);
      const types={".html":"text/html",".css":"text/css",".js":"text/javascript",".webp":"image/webp",".png":"image/png",".jpg":"image/jpeg",".mp3":"audio/mpeg",".webmanifest":"application/manifest+json"};
      res.writeHead(200,{"Content-Type":types[path.extname(target)]||"application/octet-stream","Cache-Control":"no-store"});res.end(content);
    }catch{res.writeHead(404).end();}
  });
}
module.exports={createPreview};
if(require.main===module)createPreview().listen(4173,"127.0.0.1",()=>console.log("Provider fixture: http://127.0.0.1:4173 (no live APIs)"));

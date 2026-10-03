// Isolated preview using the actual page and a local provider fixture, never live APIs.
const http=require("node:http");
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"..");
function createPreview(){
  return http.createServer((req,res)=>{
    const pathname=new URL(req.url,"http://localhost").pathname;
    const target=path.resolve(root,"."+(pathname==="/"?"/index.html":pathname));
    if(!target.startsWith(root+path.sep)){res.writeHead(403).end();return;}
    try{
      let content=fs.readFileSync(target);
      if(target===path.join(root,"index.html"))content=content.toString().replace("<head>","<head><script>"+fs.readFileSync(path.join(root,"tests/provider-fixture.js"),"utf8")+"</script>");
      const types={".html":"text/html",".js":"text/javascript",".webp":"image/webp",".png":"image/png",".mp3":"audio/mpeg",".webmanifest":"application/manifest+json"};
      res.writeHead(200,{"Content-Type":types[path.extname(target)]||"application/octet-stream","Cache-Control":"no-store"});res.end(content);
    }catch{res.writeHead(404).end();}
  });
}
module.exports={createPreview};
if(require.main===module)createPreview().listen(4173,"127.0.0.1",()=>console.log("Provider fixture: http://127.0.0.1:4173 (no live APIs)"));

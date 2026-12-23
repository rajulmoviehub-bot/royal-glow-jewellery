const https=require('node:https');
module.exports=async function(req,res){
 const raw=req.query.path;
 if(typeof raw!=='string'||!/^\/(auth|rest|storage)\/v1(?:\/|\?|$)/.test(raw)||raw.includes('://')||raw.includes('#'))return res.status(400).json({error:'Invalid upstream path'});
 const headers={};
 for(const k of ['apikey','authorization','content-type','prefer','accept','accept-profile','content-profile','range','x-client-info','x-upsert'])if(req.headers[k])headers[k]=req.headers[k];
 const target=new URL(raw,'https://vmubnpnhmfljpgehogai.supabase.co');
 const up=https.request(target,{method:req.method,headers},r=>{
 res.statusCode=r.statusCode||502;
 for(const k of ['content-type','content-range','content-length','preference-applied','location'])if(r.headers[k])res.setHeader(k,r.headers[k]);
 res.setHeader('Cache-Control','no-store');r.pipe(res);
 });
 up.setTimeout(12000,()=>up.destroy(new Error('timeout')));
 up.on('error',()=>{if(!res.headersSent)res.status(502).json({error:'Supabase connection unavailable. Please retry.'});else res.end();});
 if(req.body===undefined||req.body===null)return req.pipe(up);
 if(Buffer.isBuffer(req.body)||typeof req.body==='string')return up.end(req.body);
 up.end(JSON.stringify(req.body));
};
module.exports.config={api:{bodyParser:false}};

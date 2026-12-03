import {spawn} from 'node:child_process';
import {mkdir,open,readFile,unlink} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createConnection} from 'node:net';

const root=fileURLToPath(new URL('../',import.meta.url));
const logs=join(root,'logs'),pidFile=join(logs,'server.pid');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const alive=pid=>{try{process.kill(pid,0);return true}catch{return false}};
async function record(){try{return JSON.parse(await readFile(pidFile,'utf8'))}catch(e){if(e.code==='ENOENT')return null;throw e}}
async function identity(port){try{return await (await fetch(`http://127.0.0.1:${port}/api/runtime`,{signal:AbortSignal.timeout(1000)})).json()}catch{return null}}
async function occupied(port){return new Promise(resolve=>{const s=createConnection({host:'127.0.0.1',port});const done=value=>{s.destroy();resolve(value)};s.setTimeout(1000,()=>done(false));s.once('connect',()=>done(true));s.once('error',()=>done(false))})}
const command=process.argv[2];
try{
 if(!['up','down','status'].includes(command))throw Error('Use up, down or status');
 await mkdir(logs,{recursive:true});
 const saved=await record();
 if(command==='status'){
  const port=saved?.port??Number(process.env.PORT||4317),info=await identity(port);
  console.log(info?`Running: http://127.0.0.1:${port} (PID ${info.pid}${info.token===saved?.token?', managed':', external'})`:`${await occupied(port)?'Port occupied by another service':'Stopped'}: http://127.0.0.1:${port}`);
 }else if(command==='down'){
  if(!saved)console.log('No managed server (no logs/server.pid).');
  else if(!alive(saved.pid)){await unlink(pidFile);console.log('Removed stale PID file; server is stopped.');}
  else{
   const info=await identity(saved.port);
   if(info?.token!==saved.token||info?.pid!==saved.pid)throw Error('Cannot verify PID ownership; refusing to stop this process.');
   process.kill(saved.pid,'SIGTERM');
   for(let i=0;i<100&&alive(saved.pid);i++)await delay(100);
   if(alive(saved.pid))throw Error('Server is still stopping; retry down after active jobs finish.');
   await unlink(pidFile);console.log('Server stopped.');
  }
 }else{
  const port=Number(process.env.PORT||4317);
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('PORT must be 1–65535');
  if(await occupied(port))throw Error(`Port already answers: http://127.0.0.1:${port}. No second server started.`);
  if(saved){if(alive(saved.pid))throw Error('A managed server or launcher is already running; use npm run status.');await unlink(pidFile);}
  const lock=await open(pidFile,'wx');
  const token=randomUUID();let child;
  try{
   await lock.writeFile(JSON.stringify({pid:process.pid,port,token}));
   const log=await open(join(logs,'server.log'),'a');
   try{
    child=spawn(process.execPath,['src/server.ts'],{cwd:root,env:{...process.env,PORT:String(port),SERVER_TOKEN:token},detached:true,windowsHide:true,stdio:['ignore',log.fd,log.fd]});
    await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject)});
   }finally{await log.close()}
   child.unref();
   await lock.truncate(0);await lock.write(JSON.stringify({pid:child.pid,port,token}),0,'utf8');
   let ready=false;
   for(let i=0;i<100;i++){const info=await identity(port);if(info?.token===token){ready=true;break}if(!alive(child.pid))break;await delay(100)}
   if(!ready)throw Error('Server failed to start; see logs/server.log');
   console.log(`Connector Builder: http://127.0.0.1:${port}\nPID ${child.pid}; logs/server.log\nUse npm run down to stop.`);
  }catch(e){if(child?.pid&&alive(child.pid))child.kill();await unlink(pidFile);throw e}
  finally{await lock.close()}
 }
}catch(e){console.error(e.message);process.exitCode=1}

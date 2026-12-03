import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {mcp} from './mcp.ts';
const base=process.env.BACKEND_URL||'http://127.0.0.1:4317';
async function get(path:string){const r=await fetch(base+path);const data=await r.json();if(!r.ok)throw new Error(data.error);return data;}
await mcp({sources:()=>get('/api/sources'),track:(id,container)=>get(`/api/track/chat?sourceId=${encodeURIComponent(id)}&container=${encodeURIComponent(container)}`),watch:async(sourceId,container)=>{
  const response=await fetch(base+'/api/watch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sourceId,container})});
  const data=await response.json();if(!response.ok)throw new Error(data.error);return data;
}}).connect(new StdioServerTransport());

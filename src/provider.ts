import {operation} from './log.ts';
import {spawn} from 'node:child_process';
import {tmpdir} from 'node:os';
import {existsSync,accessSync,constants} from 'node:fs';
import {delimiter,join} from 'node:path';
import type {Generated} from './model.ts';
export interface Provider { generate(prompt:string,attempt?:number):Promise<Generated> }
export interface AskProvider { complete(prompt:string):Promise<unknown> }
// Resolve native executables or npm's JS entrypoint without invoking a shell.
export function cliCommand(name:string):{command:string;prefix:string[]}|undefined {
  for(const entry of (process.env.PATH||'').split(delimiter).filter(Boolean)){
    const dir=entry.replace(/^"|"$/g,'');
    const native=join(dir,process.platform==='win32'?name+'.exe':name);
    try{accessSync(native,process.platform==='win32'?constants.F_OK:constants.X_OK);return {command:native,prefix:[]};}catch{}
    if(process.platform==='win32'){
      const script=join(dir,'node_modules',name==='codex'?'@openai/codex/bin/codex.js':'@anthropic-ai/claude-code/cli.js');
      if(existsSync(script))return {command:process.execPath,prefix:[script]};
    }
  }
}
export function providerInfo(){
  const provider=process.env.LLM_COMMAND?'custom':process.env.LLM_PROVIDER||(cliCommand('codex')?'codex':cliCommand('claude')?'claude':'none');
  if(!['codex','claude','custom','none'].includes(provider))throw new Error('LLM_PROVIDER must be codex or claude');
  const available=provider==='custom'||(provider!=='none'&&!!cliCommand(provider));
  return {provider,available,label:available?(provider==='codex'?'ChatGPT / Codex CLI':provider==='claude'?'Claude CLI':'Custom LLM'):'встановіть Codex або Claude CLI'};
}
// A custom executable must read a prompt from stdin and emit Generated JSON to stdout.
export class CliProvider implements Provider {
  private selected?:string;
  constructor(selected?:string){this.selected=selected;}
  async generate(prompt:string,attempt=1):Promise<Generated> {
    const result:any=await this.complete(prompt,attempt);
    if(typeof result.code!=='string'||typeof result.diagnosis!=='string'||!Array.isArray(result.tests)||!result.tests.length)throw new Error('Invalid LLM code/diagnosis/tests response');
    return result;
  }
  async complete(prompt:string,attempt=1):Promise<unknown> {
    const provider=this.selected||providerInfo().provider;
    const finish=operation('llm','CLI call',{provider,attempt});
    try{
    const custom=provider==='custom'?process.env.LLM_COMMAND:undefined;
    const cli=custom?{command:custom,prefix:[]}:cliCommand(provider);
    if(!cli)throw new Error('встановіть Codex або Claude CLI');
    const command=cli.command;
    const args=custom ? JSON.parse(process.env.LLM_ARGS || '[]') : provider==='claude'? ['-p','--output-format','json','--tools','','--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--no-session-persistence','--safe-mode'] : ['exec','--ignore-user-config','--ignore-rules','--skip-git-repo-check','--ephemeral','--sandbox','read-only','--color','never','--json','-c','forced_login_method="chatgpt"','-c','web_search="disabled"','-c','features.shell_tool=false','-c','features.apps=false','-c','features.browser_use=false','-c','features.computer_use=false','-'];
    const output=await new Promise<string>((resolve,reject)=>{
      const env={...process.env}; delete env.CLAUDECODE;
      const child=spawn(command,[...cli.prefix,...args],{cwd:tmpdir(),env,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']});
      let out='',err=''; let failure:Error|undefined;
      const timer=setTimeout(()=>{failure=new Error('LLM timeout (180 seconds)');child.kill();},180000);
      child.stdout.on('data',d=>{out+=d;if(out.length>500000){failure=new Error('LLM output too large');child.kill();}});
      child.stderr.on('data',d=>{err=(err+d).slice(-2000);});
      child.on('error',e=>{clearTimeout(timer);reject(e);});
      child.on('close',code=>{clearTimeout(timer);failure?reject(failure):code===0?resolve(out):reject(new Error(`LLM exit ${code}: ${err}`));});
      child.stdin.on('error',()=>{});child.stdin.end(prompt);
    });
    let raw=output;
    if(provider==='claude'){
      const envelope=JSON.parse(output);
      if(envelope.is_error)throw new Error(`LLM: ${envelope.result}`);
      raw=envelope.result;
    }else if(provider==='codex'){
      const events=output.trim().split(/\r?\n/).map(line=>JSON.parse(line));
      const failure=events.find(e=>e.type==='error'||e.type==='turn.failed');
      if(failure)throw new Error(`LLM: ${JSON.stringify(failure)}`);
      raw=events.filter(e=>e.type==='item.completed'&&e.item?.type==='agent_message').at(-1)?.item.text;
      if(typeof raw!=='string')throw new Error('Codex returned no final message');
    }
    const result=JSON.parse(raw.replace(/^\s*```(?:json)?\s*/,'').replace(/\s*```\s*$/,''));
    finish(true);return result;
    }catch(error){finish(false,{reason:error instanceof Error?error.name:'Error'});throw error;}
  }
}

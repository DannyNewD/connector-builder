import {zipSync} from 'fflate';
import {readFile,readdir,writeFile,lstat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
const entries={};
async function add(relative){
  if(relative.split('/').some(part=>/^(?:node_modules|data|backups|\.demo-data|\.git)$/.test(part)||/^\.env(?:\.|$)/.test(part)||/\.bak$|\.backup|\.zip$/.test(part)))return;
  const full=join(root,relative),stat=await lstat(full);
  if(stat.isSymbolicLink())throw Error('Refusing symlink: '+relative);
  if(stat.isDirectory()){for(const name of await readdir(full))await add(relative+'/'+name);}
  else entries['connector-builder/'+relative]=new Uint8Array(await readFile(full));
}
// Explicit distribution list keeps state, credentials, dependencies and backups out.
for(const name of ['README.md','TROUBLESHOOTING.md','SETUP_PROMPT.md','CONTRACT.md','SOURCES.md','AGENTS.md','CLAUDE.md','LICENSE','.gitignore','.nvmrc','package.json','package-lock.json','tsconfig.json','src','test','fixtures','scripts'])await add(name);
await writeFile(join(root,'connector-builder.zip'),zipSync(entries));
console.log('Created connector-builder.zip ('+Object.keys(entries).length+' files)');

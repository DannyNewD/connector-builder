const vm=require('node:vm');
let input='';
process.stdin.on('data',d=>{input+=d;if(input.length>500000)process.exit(2)});
process.stdin.on('end',()=>{
  try {
    const {code,raw,container}=JSON.parse(input);
    // Only serialized primitives cross the context boundary; no host functions or objects.
    const context=vm.createContext(Object.create(null),{codeGeneration:{strings:false,wasm:false}});
    const program=`"use strict";\n${code}\nJSON.stringify(parse(${JSON.stringify(raw)}, ${JSON.stringify({container})}));`;
    const result=new vm.Script(program).runInContext(context,{timeout:800});
    if(typeof result!=='string'||result.length>200000)throw new Error('Invalid output');
    process.stdout.write(result);
  }catch(e){process.stderr.write(String(e.message));process.exitCode=1;}
});

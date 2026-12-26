// Copies the texture decoder from three.js. Its glue code builds functions from text, which the game's security rules forbid,
// so those two steps are replaced with ordinary functions that do the same.
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const from = path.resolve(path.dirname(createRequire(import.meta.url).resolve('three')), '../examples/jsm/libs/basis');
const to = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../apps/web/public/assets/basis');
const SWAPS = [[
  'let[args,invokerFnBody]=createJsInvoker(argTypes,isClassMethodFunc,returns,isAsync);args.push(invokerFnBody);var invokerFn=newFunc(Function,args)(...closureArgs);',
  `var invokerFn=function(...given){
if(given.length!==argCount-2)throwBindingError("function "+humanName+" called with "+given.length+" arguments, expected "+(argCount-2));
var stack=needsDestructorStack?[]:null,wired=[];
if(isClassMethodFunc)wired.push(argTypes[1].toWireType(stack,this));
for(var k=0;k<argCount-2;++k)wired.push(argTypes[k+2].toWireType(stack,given[k]));
var rv=cppInvokerFunc(cppTargetFunc,...wired);
if(needsDestructorStack)runDestructors(stack);
else for(var k=isClassMethodFunc?1:2,at=0;k<argTypes.length;++k,++at)if(argTypes[k].destructorFunction!==null)argTypes[k].destructorFunction(wired[at]);
if(returns)return argTypes[0].fromWireType(rv)};`,
], [
  'var invokerFunction=newFunc(Function,params)(...args);',
  `var invokerFunction=function(obj,func,destructorsRef,from){
var values=[],at=0;
for(var k=0;k<argCount;++k){values.push(types[k].readValueFromPointer(from+at));at+=types[k].argPackAdvance}
var rv=kind===1?new func(...values):kind===0?func.call(obj,...values):func.call(...values);
if(!retType.isVoid)return emval_returnValue(retType,destructorsRef,rv)};`,
]];

export async function copyDecoder() {
  let text = await readFile(path.join(from, 'basis_transcoder.js'), 'utf8');
  for (const [old, safe] of SWAPS) {
    if (text.split(old).length !== 2) throw new Error('The texture decoder changed. Update tools/assets/decoder.mjs.');
    text = text.replace(old, () => safe);
  }
  await mkdir(to, { recursive: true });
  await writeFile(path.join(to, 'basis_transcoder.js'), text);
  await copyFile(path.join(from, 'basis_transcoder.wasm'), path.join(to, 'basis_transcoder.wasm'));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await copyDecoder();

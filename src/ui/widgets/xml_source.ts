/** Shared XML source tools. Formatting preserves lexical tokens instead of serializing a DOM. */
export const XML_HIGHLIGHT_LIMIT=256*1024;
type Token={kind:'tag'|'text'|'comment'|'cdata'|'pi';raw:string};
function tokens(source:string):Token[]{
 const result:Token[]=[];let cursor=0;
 while(cursor<source.length){
  if(source[cursor]!=='<'){const end=source.indexOf('<',cursor),stop=end<0?source.length:end;result.push({kind:'text',raw:source.slice(cursor,stop)});cursor=stop;continue;}
  const special=source.startsWith('<!--',cursor)?['comment','-->']:source.startsWith('<![CDATA[',cursor)?['cdata',']]>']:source.startsWith('<?',cursor)?['pi','?>']:null;
  if(special){const end=source.indexOf(special[1],cursor+2);if(end<0)throw new Error('Unclosed XML token.');const stop=end+special[1].length;result.push({kind:special[0] as Token['kind'],raw:source.slice(cursor,stop)});cursor=stop;continue;}
  if(source.startsWith('<!',cursor))throw new Error('XML document types and entity declarations are not supported.');
  let end=cursor+1,quote='';
  for(;end<source.length;end++){const char=source[end];if(quote){if(char===quote)quote='';}else if(char==='"'||char==="'")quote=char;else if(char==='>')break;}
  if(end===source.length)throw new Error('Unclosed XML tag.');result.push({kind:'tag',raw:source.slice(cursor,end+1)});cursor=end+1;
 }
 return result;
}
type ElementNode={kind:'element';open:string;close:string;name:string;children:XmlNode[];start:number;end:number;preserve:boolean};
type XmlNode=Token|ElementNode;
const structuralWhitespace=(value:string)=>/^[ \t\r\n]*$/.test(value);
/** DOM validation is separate from rendering; the original strings remain the source of truth. */
export function validateXmlSource(source:string):void{
 // Lexical scanning distinguishes declarations from the same text inside comments or CDATA.
 tokens(source);
 const parsed=new DOMParser().parseFromString(source,'application/xml');
 if(parsed.getElementsByTagNameNS('http://www.mozilla.org/newlayout/xml/parsererror.xml','parsererror').length)throw new Error('Invalid XML. Correct the document before formatting.');
}
/** Only indentation between structural nodes changes. Mixed content and xml:space subtrees stay byte-for-byte. */
export function formatXmlSource(source:string,validate:(source:string)=>void=validateXmlSource):string{
 validate(source);
 const bom=source.startsWith('\uFEFF')?'\uFEFF':'',input=bom?source.slice(1):source,newline=source.includes('\r\n')?'\r\n':'\n',nodes:XmlNode[]=[],stack:ElementNode[]=[];
 let offset=0;
 for(const token of tokens(input)){
  const target=stack.length?stack[stack.length-1].children:nodes;
  if(token.kind==='tag'&&token.raw.startsWith('</')){
   const node=stack.pop(),name=/^<\/([^\s>]+)/.exec(token.raw)?.[1];if(!node||node.name!==name)throw new Error('Mismatched XML closing tag.');node.close=token.raw;node.end=offset+token.raw.length;
  }else if(token.kind==='tag'&&!/\/\s*>$/.test(token.raw)){
   const name=/^<([^\s/>]+)/.exec(token.raw)?.[1];if(!name)throw new Error('Invalid XML element.');
   const node:ElementNode={kind:'element',open:token.raw,close:'',name,children:[],start:offset,end:0,preserve:/\sxml:space\s*=/.test(token.raw)};target.push(node);stack.push(node);if(stack.length>256)throw new Error('XML is too deeply nested to format. Its source has not changed.');
  }else target.push(token);
  offset+=token.raw.length;
 }
 if(stack.length)throw new Error('Incomplete XML document.');
 const render=(node:XmlNode,depth:number):string=>{
  if(node.kind!=='element')return node.raw;
  const structural=node.children.filter(child=>child.kind!=='text'||!structuralWhitespace(child.raw));
  if(node.preserve||node.children.some(child=>child.kind==='cdata'||child.kind==='text'&&!structuralWhitespace(child.raw))||!structural.length)return input.slice(node.start,node.end);
  return node.open+newline+structural.map(child=>'  '.repeat(depth+1)+render(child,depth+1)).join(newline)+newline+'  '.repeat(depth)+node.close;
 };
 const formatted=bom+nodes.filter(node=>node.kind!=='text'||!structuralWhitespace(node.raw)).map(node=>render(node,0)).join(newline)+(input.endsWith('\n')?newline:'');
 if(new TextEncoder().encode(formatted).length>8*1024*1024)throw new Error('Formatted XML would exceed the 8 MiB file limit. Its source has not changed.');
 return formatted;
}
const escape=(value:string)=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
/** Returns escaped, inert markup only; incomplete input is shown as plain text until it is complete. */
export function highlightXmlSource(source:string):string{
 if(source.length>XML_HIGHLIGHT_LIMIT)return escape(source);
 let parts:Token[];try{parts=tokens(source);}catch{return escape(source);}
 return parts.map(token=>{
  if(token.kind==='text')return escape(token.raw).replace(/&amp;(#[xX]?[0-9a-fA-F]+|[A-Za-z_:][\w.:-]*);/g,'<span class="recoil-xml-entity">$&</span>');
  if(token.kind!=='tag')return '<span class="recoil-xml-'+token.kind+'">'+escape(token.raw)+'</span>';
  let cursor=0,result='';
  for(const match of token.raw.matchAll(/([^\s=<>/'"]+)(\s*=\s*)("[^"]*"|'[^']*')/g)){const start=match.index!;result+=escape(token.raw.slice(cursor,start))+'<span class="recoil-xml-attribute">'+escape(match[1])+'</span>'+escape(match[2])+'<span class="recoil-xml-value">'+escape(match[3])+'</span>';cursor=start+match[0].length;}
  return '<span class="recoil-xml-tag">'+result+escape(token.raw.slice(cursor))+'</span>';
 }).join('');
}
/** Enhances an existing textarea, preserving its native editing, selection and accessibility behavior. */
export function installXmlSyntaxHighlighting(editor:HTMLTextAreaElement):{refresh:()=>void;destroy:()=>void}{
 const surface=document.createElement('div'),paint=document.createElement('pre'),hint=document.createElement('span'),style=document.createElement('style');
 surface.className='recoil-xml-source';paint.className='recoil-xml-paint';paint.setAttribute('aria-hidden','true');hint.className='recoil-xml-hint';hint.hidden=true;hint.textContent='Syntax colors are paused for this large file. Editing and Format XML remain available.';
 style.textContent=XML_SOURCE_STYLES;editor.before(surface);surface.append(style,paint,editor,hint);editor.wrap='off';editor.classList.add('recoil-xml-input');
 let frame=0;
 const scroll=()=>{if(editor.clientWidth&&editor.clientHeight){paint.style.width=(editor.clientWidth+2)+'px';paint.style.height=(editor.clientHeight+2)+'px';}paint.scrollTop=editor.scrollTop;paint.scrollLeft=editor.scrollLeft;};
 const refresh=()=>{const active=editor.value.length<=XML_HIGHLIGHT_LIMIT;surface.dataset.highlight=String(active);paint.hidden=!active;hint.hidden=active;if(active)paint.innerHTML=highlightXmlSource(editor.value)+'\n';else paint.textContent='';scroll();};
 const schedule=()=>{if(frame)cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{frame=0;refresh();});};
 const observer=new ResizeObserver(schedule);observer.observe(editor);editor.addEventListener('input',schedule);editor.addEventListener('scroll',scroll);refresh();
 return {refresh:schedule,destroy(){observer.disconnect();if(frame)cancelAnimationFrame(frame);editor.removeEventListener('input',schedule);editor.removeEventListener('scroll',scroll);surface.before(editor);surface.remove();editor.classList.remove('recoil-xml-input');}};
}
export const XML_SOURCE_STYLES=[
'.recoil-xml-source{position:relative;min-height:0;min-width:0;height:100%;background:var(--ag-bg,#0f172a);border-radius:6px;overflow:hidden}',
'.recoil-xml-source .recoil-xml-paint,.recoil-xml-source .recoil-xml-input{box-sizing:border-box;position:absolute;inset:0;margin:0;width:100%;height:100%;min-height:0;padding:10px;border:1px solid var(--ag-border,#334155);border-radius:6px;font:12px/1.45 "Cascadia Code",Consolas,monospace;letter-spacing:normal;tab-size:4;white-space:pre;text-align:left}',
'.recoil-xml-source .recoil-xml-paint{pointer-events:none;overflow:hidden;color:var(--ag-text,#e2e8f0)}',
'.recoil-xml-source .recoil-xml-input{resize:none;overflow:auto;background:transparent;color:var(--ag-text,#e2e8f0);caret-color:#f8fafc}',
'.recoil-xml-source[data-highlight="true"] .recoil-xml-input{color:transparent;-webkit-text-fill-color:transparent}',
'.recoil-xml-source .recoil-xml-input::selection{background:rgba(96,165,250,.35)}',
'.recoil-xml-source .recoil-xml-tag{color:#93c5fd}.recoil-xml-source .recoil-xml-attribute{color:#c4b5fd}.recoil-xml-source .recoil-xml-value{color:#fcd34d}.recoil-xml-source .recoil-xml-comment{color:#94a3b8}.recoil-xml-source .recoil-xml-cdata,.recoil-xml-source .recoil-xml-pi{color:#67e8f9}.recoil-xml-source .recoil-xml-entity{color:#f9a8d4}',
'.recoil-xml-hint{position:absolute;bottom:8px;right:20px;left:20px;pointer-events:none;background:var(--ag-surface,#1e293b);color:var(--ag-muted,#94a3b8);padding:4px 8px;font-size:11px;border-radius:4px}',
'.recoil-xml-source [hidden]{display:none}'
].join('\n');

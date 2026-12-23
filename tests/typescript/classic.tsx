/** @jsxRuntime classic
 *  @jsx h
 *  @jsxFrag Frag */
const Frag = 'frag';
const h = (type: any, props: any, ...children: any[]) => [type, props, ...children];
console.log(JSON.stringify(<div id="a" key="k">x<Frag /><>{1}{2}</><b></b></div>));

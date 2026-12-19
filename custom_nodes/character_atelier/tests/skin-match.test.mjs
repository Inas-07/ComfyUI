import {test} from "node:test";
import assert from "node:assert/strict";
import {suggestSamples,validTones,formatPalette} from "../web/skin_match.mjs";

const width=126,height=144;
function fixture(tone=[202,157,139]){
  const data=new Uint8ClampedArray(width*height*4),edit=new Uint8ClampedArray(data.length);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const k=4*(y*width+x);
    const inPatch=x>=33&&x<81&&y>=18&&y<72;
    const shade=Math.round((y-45)*.7);
    data.set(inPatch?[...tone.map(n=>n+shade),255]:[230,230,235,255],k);
    if(x>=66)edit[k+3]=255;
    if(x<42)data[k+3]=0;
  }
  return {data,edit};
}
test("automatic samples contain only opaque unselected pixels, including darker tones",()=>{
  for(const rgb of [[239,210,210],[183,121,85],[101,67,46]]){
    const {data,edit}=fixture(rgb);
    const result=suggestSamples(data,width,height,edit);
    assert(result);
    assert(validTones(formatPalette(result.tones)));
    for(const {x,y} of result.samples){
      for(let dy=0;dy<result.step;dy++)for(let dx=0;dx<result.step;dx++){
        const k=4*((y+dy)*width+x+dx);
        assert.equal(edit[k+3],0);
        assert.equal(data[k+3],255);
        assert(x+dx>=42&&x+dx<66);
      }
    }
  }
});
test("empty, monochrome, uniform and fully selected references are rejected",()=>{
  const {data,edit}=fixture();
  edit.fill(255);assert.equal(suggestSamples(data,width,height,edit),null);
  edit.fill(0);
  for(const color of [[235,214,206,255],[120,120,120,255],[210,159,140,0]]){
    for(let i=0;i<data.length;i+=4)data.set(color,i);
    assert.equal(suggestSamples(data,width,height,edit),null);
  }
  assert.throws(()=>suggestSamples(data,width,height,new Uint8Array(4)));
});
test("only three valid RGB samples are accepted as a remembered palette",()=>{
  assert(validTones("#EAD1E1 DDEEFF #221111"));
  assert(!validTones("bad"));
  assert(!validTones("#111111 #222222"));
  assert(!validTones("#112233 #xxxxxx #445566"));
});

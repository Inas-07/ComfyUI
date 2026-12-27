import {test} from "node:test";
import assert from "node:assert/strict";
import {loraNotes, sourceUrl} from "../web/lora_notes.mjs";

const file = "风格/demo.safetensors";
const other = "角色/demo.safetensors";
const url = "https://example.org/model?id=1&version=2#download";

function storage() {
  return {
    writes:0,
    async fetchApi(path, options) {
      assert.equal(decodeURIComponent(path.split("?")[0]), "/userdata/character_atelier/lora-notes.json");
      if (options.method === "POST") {
        this.writes++;
        if (this.failWrite) return new Response(null,{status:500});
        this.body = options.body;
        return new Response();
      }
      assert.equal(options.cache,"no-store");
      if (this.failRead) return new Response(null,{status:403});
      return this.body ? new Response(this.body) : new Response(null,{status:404});
    }
  };
}

test("workflows share notes by relative path, merge later edits and clear only the selected file", async () => {
  const api = storage(), first = loraNotes(api), second = loraNotes(api);
  await first.refresh();
  await second.save("风格\\demo.safetensors"," 柔光 "," "+url+" ");
  await first.save(other,"角色","");
  assert.deepEqual(first.get(file),{name:"柔光",url});
  await second.refresh();
  assert.deepEqual(second.get(other),{name:"角色",url:""});
  await second.save(file,"",url);
  assert.deepEqual(second.get("风格\\demo.safetensors"),{name:"",url});
  await second.save(file," "," ");
  await first.refresh();
  assert.equal(first.get(file),undefined);
  assert.equal(first.get(other).name,"角色");
});

test("unreadable or malformed data is never overwritten and failed writes keep the last good notes", async () => {
  const api = storage(), notes = loraNotes(api);
  await notes.save(file,"原名",url);
  const original = api.body;
  api.failRead = true;
  await assert.rejects(notes.save(file,"改名",""),/403/);
  api.failRead = false;
  for (const broken of ["{", '{"version":1,"notes":{"demo":{"name":42,"url":""}}}']) {
    api.body = broken;
    await assert.rejects(notes.save(file,"改名",""),/格式/);
    assert.equal(api.body,broken);
  }
  assert.equal(api.writes,1);
  api.body = original;
  api.failWrite = true;
  await assert.rejects(notes.save(file,"",""),/500/);
  assert.equal(api.body,original);
  assert.deepEqual(notes.get(file),{name:"原名",url});
});

test("only absolute HTTP and HTTPS links are accepted for display and storage", async () => {
  const api = storage(), notes = loraNotes(api);
  assert.equal(sourceUrl("HTTP://example.org"),"http://example.org/");
  assert.equal(sourceUrl(url),url);
  for (const bad of ["javascript:alert(1)","file:///model","//example.org","https://","http://bad host"]) {
    assert.equal(sourceUrl(bad),"");
    await assert.rejects(notes.save(file,"示例",bad),/源下载地址/);
  }
  assert.equal(api.writes,0);
});

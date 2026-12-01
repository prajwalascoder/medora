import { beforeAll, describe, expect, test } from "vitest";
import { historicalInput } from "../backend/import";
import { allocate, config, historicalConfigurations, score } from "../backend/papers";
import { eligibility, materialize, publicQuestion, repeatFamilies, snapshot } from "../backend/questions";
import type { Canonical } from "../backend/schema";

let rows:Canonical[];
beforeAll(async()=>{rows=(await historicalInput()).records;},20_000);
describe("historical eligibility and rendering",()=>{
  test("matches all five Phase 2.5 gates",()=>{
    const counts=rows.map(eligibility);
    expect(Object.fromEntries(["archive","practice","mock","ai","review"].map(key=>
      [key,counts.filter(r=>r[key as keyof typeof r]).length])))
      .toEqual({archive:6547,practice:6484,mock:585,ai:636,review:5885});
  });
  test("retains ordered images and accessible controls with no answer fields",()=>{
    const row=rows.find(q=>q.original.year===2026&&q.original.session==="re_examination"&&q.original.question_number===7)!;
    const item=publicQuestion(materialize(row,"tests",1,row.id,"tests"));
    expect(item.render.mode).toBe("image-first");
    expect(item.render.segments.map(s=>s.page)).toEqual([6,7]);
    expect(item.render.options.map(o=>o.accessibleLabel)).toEqual(["Option A","Option B","Option C","Option D"]);
    expect(JSON.stringify(item)).not.toMatch(/acceptedOptions|source_pdf|worked_solution|\/Users\//);
  });
  test("keeps disputed items in archive and out of scored/AI use",()=>{
    const disputed=rows.filter(q=>q.findings.some(f=>f.code==="official_publisher_disagreement"));
    expect(disputed).toHaveLength(2);
    expect(disputed.map(eligibility)).toEqual(Array.from({length:2},()=>({archive:true,practice:false,mock:false,ai:false,review:true})));
  });
});
test("matches overlapping quota pools without picking two variants",()=>{
  const p={_id:"p",family:"one"}, variant={_id:"variant",family:"one"}, alternative={_id:"q",family:"two"};
  const quotas=[{id:"mixed",count:1,pool:[p,alternative]},{id:"restricted",count:1,pool:[variant]}];
  const result=allocate(quotas,"seed");
  expect(result).toEqual(allocate(quotas,"seed"));
  expect(result.assigned.map(row=>row.item._id)).toEqual(["q","variant"]);
  expect(allocate([{...quotas[0],pool:[p]},quotas[1]],"seed").feasible).toBe(false);
});
test("preserves transitive repeat families through an ineligible bridge",()=>{
  const families=repeatFamilies([{id:"a",duplicate_cluster_ids:["left"]},{id:"bridge",duplicate_cluster_ids:["left","right"]},
    {id:"z",duplicate_cluster_ids:["right"]}]);
  expect(families.get("a")).toBe(families.get("z"));
});
test("scoring uses the real accepted answer and applies section limits to the maximum",()=>{
  const qs=rows.filter(q=>eligibility(q).mock).slice(0,3);
  const slots=qs.map(q=>({bucket:"optional",question:snapshot(materialize(q,"tests",1,q.id,"tests"))}));
  const cfg=config.parse({seed:"deterministic",quotas:[{id:"optional",count:3,answerLimit:2}],
    scoring:{correct:4,incorrect:-1,unanswered:-1}});
  const result=score({config:cfg,slots},new Map([[qs[0].id,qs[0].answer.effective_options[0]]]));
  expect(result).toMatchObject({points:3,maximum:8,correct:1,answered:1});
  expect(result.outcomes.reduce((sum,row)=>sum+row.points,0)).toBe(3);
});
test("historical presets preserve displayed and counted slots",()=>{
  const slots=historicalConfigurations.map(({quotas,durationMinutes})=>{
    const parsed=config.parse({quotas,durationMinutes,seed:"historical"});
    return [parsed.quotas.reduce((n,q)=>n+q.count,0),parsed.quotas.reduce((n,q)=>n+(q.answerLimit??q.count),0),parsed.durationMinutes];
  });
  expect(slots).toEqual([[180,180,180],[200,180,180],[200,180,200]]);
});

import { readFile } from "node:fs/promises";
import { z } from "zod";
import { collection, database, hash, transaction } from "./db";
import { allCrops, chapterKey, materialize, repeatFamilies, stableAsset, type Asset, type Question } from "./questions";
import { canonical, inventory, taxonomy } from "./schema";

export async function historicalInput() {
  const [bank, source, syllabus] = await Promise.all([
    readFile("data/phase25/question_bank_canonical.json", "utf8"),
    readFile("reports/source_inventory.json", "utf8"),
    readFile("data/syllabus_taxonomy.json", "utf8"),
  ]);
  return {records:z.array(canonical).parse(JSON.parse(bank)), papers:inventory.parse(JSON.parse(source)),
    syllabus:taxonomy.parse(JSON.parse(syllabus)), inputDigest:hash(bank)};
}
export async function importHistorical() {
  const {records, papers, syllabus, inputDigest} = await historicalInput();
  const db = await database(), questions = collection<Question>(db,"questions");
  const byPaper = new Map(papers.map(paper => [paper.sha256,paper]));
  const families = repeatFamilies(records);
  const ids = new Set<string>(), appearances = new Set<string>(), paperCounts = new Map<string,number>();
  const manifest = new Map<string,Asset>();
  for (const row of records) {
    const q = row.original, paper = byPaper.get(q.source_pdf_sha256);
    const appearance = `${q.source_pdf_sha256}:${q.question_number}`;
    if (ids.has(q.id) || appearances.has(appearance) || !paper ||
      paper.path !== q.source_pdf || paper.year !== q.year || paper.session !== q.session || paper.examination !== q.examination)
      throw new Error(`Conflicting historical identity ${q.id}`);
    ids.add(q.id);
    appearances.add(appearance);
    paperCounts.set(paper.sha256,(paperCounts.get(paper.sha256)||0)+1);
    for (const crop of allCrops(row)) {
      const asset = stableAsset(crop);
      if (manifest.has(asset._id) && manifest.get(asset._id)?.sha256 !== asset.sha256) throw new Error("Asset key has conflicting bytes");
      manifest.set(asset._id,asset);
    }
  }
  for (const paper of papers) if (paperCounts.get(paper.sha256) !== paper.observed_question_count)
    throw new Error(`Historical question count differs for ${paper.filename}`);

  const syllabusId = hash(syllabus.version);
  const {topics: _topics,...syllabusMetadata}=syllabus;
  await collection<{_id:string}>(db,"syllabusVersions").updateOne({_id:syllabusId},{$setOnInsert:syllabusMetadata}, {upsert:true});
  const chapters = new Map();
  const topics = new Map();
  for (const topic of syllabus.topics) {
    const key = chapterKey(syllabusId,topic.source_subject,topic.chapter,topic.class_level);
    chapters.set(key,{syllabusId,subject:topic.source_subject,name:topic.chapter,grade:topic.class_level});
    topics.set(topic.id,{...topic,chapterId:key,syllabusId,name:topic.topic});
  }
  async function insertMetadata(name: string, values: Iterable<[string,object]>) {
    const col = collection<{_id:string}>(db,name);
    for (const [key,value] of values) await col.updateOne({_id:key},{$setOnInsert:value},{upsert:true});
  }
  await insertMetadata("subjects",["Physics","Chemistry","Biology"].map(name => [name.toLowerCase(),{name}]));
  await insertMetadata("chapters",chapters.entries());
  const topicCollection=collection<{_id:string;id:string;syllabusId:string}>(db,"topics");
  for (const [id,topic] of topics) await topicCollection.updateOne({id,syllabusId},
    {$setOnInsert:{...topic,_id:hash(JSON.stringify([syllabusId,id]))}},{upsert:true});
  await insertMetadata("examinationPapers",papers.map(paper => [paper.sha256,paper]));
  const assets = collection<Asset>(db,"assets");
  const assetRows = [...manifest.values()];
  for (let index=0; index<assetRows.length; index+=400) {
    await assets.bulkWrite(assetRows.slice(index,index+400).map(item => ({
      updateOne:{filter:{_id:item._id,sha256:item.sha256},update:{$setOnInsert:item},upsert:true},
    })),{ordered:false});
  }

  const stats = {inserted:0, updated:0, unchanged:0};
  for (let index=0; index<records.length; index+=75) {
    const batch = records.slice(index,index+75);
    const delta = await transaction(async session => {
      const current = await questions.find({_id:{$in:batch.map(q=>q.id)}},{session, projection:{revision:1,importedHash:1}}).toArray();
      const existing = new Map(current.map(q => [q._id,q]));
      const changed: Question[] = [];
      let inserted=0, updated=0, unchanged=0;
      for (const row of batch) {
        const prior = existing.get(row.id);
        const family = families.get(row.id)!;
        const importedHash = hash(JSON.stringify([row,syllabusId,family]));
        if (prior?.importedHash === importedHash) { unchanged++; continue; }
        if (prior) {
          const priorVersion = await collection<ReturnType<typeof versionDocument>>(db,"questionVersions").findOne({_id:`${row.id}:${prior.revision}`},{session});
          if (priorVersion?.origin === "admin") throw new Error(`Reconcile reviewed question ${row.id} before importing changed source data`);
          updated++;
        } else inserted++;
        changed.push(materialize(row,syllabusId,(prior?.revision||0)+1,family,importedHash));
      }
      if (changed.length) {
        await questions.bulkWrite(changed.map(q => ({
          replaceOne:{filter:{_id:q._id},replacement:q,upsert:true},
        })),{session});
        await collection<ReturnType<typeof versionDocument>>(db,"questionVersions").insertMany(changed.map(q => versionDocument(q,"import")), {session});
        await collection<ReturnType<typeof sourceDocument>>(db,"questionSources").insertMany(changed.map(sourceDocument),{session});
      }
      return {inserted,updated,unchanged};
    });
    for (const key of ["inserted","updated","unchanged"] as const) stats[key]+=delta[key];
  }
  const counts = await Promise.all((["archive","practice","mock","ai","review"] as const)
    .map(async mode => [mode,await questions.countDocuments({[mode]:true})] as const));
  const report = {inputDigest, questions:records.length, storedQuestions:await questions.countDocuments(), papers:papers.length,
    years:new Set(papers.map(p=>p.year)).size, assets:assetRows.length, syllabusVersion:syllabus.version, stats,
    readiness:Object.fromEntries(counts), countsMatch:(await questions.countDocuments())===records.length,
    versionCount:await collection(db,"questionVersions").countDocuments(),
    sourceCount:await collection(db,"questionSources").countDocuments()};
  if (!report.countsMatch) throw new Error("Stored bank count differs from canonical input");
  await collection<{_id:string}>(db,"applicationSettings")
    .updateOne({_id:"historical-import"},{$set:{...report,completedAt:new Date()}},{upsert:true});
  const quality=JSON.parse(await readFile("reports/phase2_5_summary.json","utf8"));
  await collection<{_id:string}>(db,"applicationSettings").updateOne({_id:"historical-quality"},
    {$set:{report:quality,sourceDigest:inputDigest}},{upsert:true});
  return report;
}
export function versionDocument(q: Question, origin: "import" | "admin") {
  return {_id:`${q._id}:${q.revision}`,questionId:q._id,revision:q.revision,origin,record:q.record,createdAt:new Date()};
}
export function sourceDocument(q: Question) {
  const {original,answer} = q.record;
  return {_id:`${q._id}:${q.revision}`, questionId:q._id, revision:q.revision, paperId:q.paperId, number:q.number,
    pages:original.source_page_numbers, boxes:original.source_bounding_boxes, contentHash:original.content_hash,
    assets:allCrops(q.record).map(stableAsset).map(item=>item._id), publisher:answer.publisher_key, official:answer.official};
}

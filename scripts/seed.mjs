import { Client } from 'pg';
import { config } from 'dotenv';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, realpath, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

config({ path: '.env.local' });

export const syntheticEvents = [
  {
    slug: 'yerel-game-jam-yayinlandi',
    name: 'Yerel Game Jam 2026',
    year: 2026,
    description: 'Katılımcıların kısa sürede özgün oyunlar geliştirdiği sentetik bir etkinlik.',
    date: '2026-10-17',
    status: 'published',
  },
  {
    slug: 'yerel-game-jam-taslak',
    name: 'Yerel Game Jam 2027 Taslağı',
    year: 2027,
    description: 'Yalnızca düzenleme aşamasında kullanılmak üzere hazırlanmış sentetik taslak.',
    date: '2027-05-15',
    status: 'draft',
  },
  {
    slug: 'yerel-game-jam-arsiv',
    name: 'Yerel Game Jam 2025 Arşivi',
    year: 2025,
    description: 'Tamamlanmış ve ziyaretçi arşivinde gösterilen sentetik etkinlik.',
    date: '2025-06-21',
    status: 'archived',
  },
];

export async function seedSyntheticEvents(client) {
  await client.query('BEGIN');
  try {
    for (const event of syntheticEvents) {
      await client.query(
        `INSERT INTO events (slug, name, event_year, description, event_date, status)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (slug) DO UPDATE SET
           name = EXCLUDED.name,
           event_year = EXCLUDED.event_year,
           description = EXCLUDED.description,
           event_date = EXCLUDED.event_date,
           status = EXCLUDED.status`,
        [event.slug, event.name, event.year, event.description, event.date, event.status],
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

const DEMO_AUTHOR = 'synthetic-game-demo-author';
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let value = n; for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1; table[n] = value >>> 0; }
  return table;
})();
function crc32(buffer) { let crc = 0xffffffff; for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8); return (crc ^ 0xffffffff) >>> 0; }
function zipFiles(entries) {
  const local = [], directory = []; let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const filename = Buffer.from(name), bytes = Buffer.from(content), crc = crc32(bytes);
    const header = Buffer.alloc(30); header.writeUInt32LE(0x04034b50,0); header.writeUInt16LE(20,4); header.writeUInt16LE(0,6); header.writeUInt16LE(0,8); header.writeUInt16LE(0,10); header.writeUInt16LE(0,12); header.writeUInt32LE(crc,14); header.writeUInt32LE(bytes.length,18); header.writeUInt32LE(bytes.length,22); header.writeUInt16LE(filename.length,26); header.writeUInt16LE(0,28);
    local.push(header, filename, bytes);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50,0); central.writeUInt16LE(20,4); central.writeUInt16LE(20,6); central.writeUInt16LE(0,8); central.writeUInt16LE(0,10); central.writeUInt16LE(0,12); central.writeUInt16LE(0,14); central.writeUInt32LE(crc,16); central.writeUInt32LE(bytes.length,20); central.writeUInt32LE(bytes.length,24); central.writeUInt16LE(filename.length,28); central.writeUInt16LE(0,30); central.writeUInt16LE(0,32); central.writeUInt16LE(0,34); central.writeUInt16LE(0,36); central.writeUInt32LE(0,38); central.writeUInt32LE(offset,42);
    directory.push(central, filename); offset += header.length + filename.length + bytes.length;
  }
  const directoryBytes = Buffer.concat(directory), localBytes = Buffer.concat(local), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0); end.writeUInt16LE(0,4); end.writeUInt16LE(0,6); end.writeUInt16LE(Object.keys(entries).length,8); end.writeUInt16LE(Object.keys(entries).length,10); end.writeUInt32LE(directoryBytes.length,12); end.writeUInt32LE(localBytes.length,16); end.writeUInt16LE(0,20);
  return Buffer.concat([localBytes,directoryBytes,end]);
}
function pngChunk(type, data) {
  const tag = Buffer.from(type), body = Buffer.concat([tag,data]), output = Buffer.alloc(12 + data.length);
  output.writeUInt32BE(data.length,0); body.copy(output,4); output.writeUInt32BE(crc32(body),8 + data.length); return output;
}
function makeCover(upper, lower) {
  const width=480,height=300, raw=Buffer.alloc(height*(1+width*4));
  for(let y=0;y<height;y++){const row=y*(1+width*4);raw[row]=0;for(let x=0;x<width;x++){const mix=y/height, i=row+1+x*4;raw[i]=Math.round(upper[0]*(1-mix)+lower[0]*mix);raw[i+1]=Math.round(upper[1]*(1-mix)+lower[1]*mix);raw[i+2]=Math.round(upper[2]*(1-mix)+lower[2]*mix);raw[i+3]=255;}}
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',ihdr),pngChunk('IDAT',deflateSync(raw)),pngChunk('IEND',Buffer.alloc(0))]);
}
function demoManifest() {
  const playableHtml = `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Yıldız Patikası</title><style>body{margin:0;background:#11182c;color:#fff;font:18px system-ui;display:grid;min-height:100vh;place-items:center}main{text-align:center;padding:16px}canvas{width:min(92vw,720px);height:auto;background:linear-gradient(#152651,#342653);border:2px solid #f3cc7a;border-radius:18px}button{padding:10px 16px;border-radius:99px;border:0;background:#f3cc7a;color:#17213d;font-weight:700}pre{font-size:12px;white-space:pre-wrap}</style><main><h1>Yıldız Patikası</h1><p>Yıldızları topla, bulutlardan kaç. Ok tuşlarıyla hareket et.</p><canvas id="c" width="720" height="400" aria-label="Yıldız toplama oyunu"></canvas><p><button id="again">Yeniden başlat</button> <span id="score">Yıldız: 0</span></p><pre id="isolation" aria-live="polite">Modül başlatılıyor…</pre></main><script type="module" src="game.js"></script></html>`;
  const gameJs = `const c=document.querySelector('#c'),x=c.getContext('2d'),score=document.querySelector('#score');let p={x:60,y:200},star={x:500,y:130},n=0,keys={};addEventListener('keydown',e=>keys[e.key]=true);addEventListener('keyup',e=>keys[e.key]=false);document.querySelector('#again').onclick=()=>{p={x:60,y:200};n=0;score.textContent='Yıldız: 0'};function draw(){x.clearRect(0,0,720,400);for(let i=0;i<24;i++){x.fillStyle='#ffffffaa';x.fillRect((i*137)%720,(i*71)%390,3,3)}x.fillStyle='#f3cc7a';x.beginPath();x.arc(star.x,star.y,14,0,7);x.fill();x.fillStyle='#8de3d0';x.beginPath();x.arc(p.x,p.y,19,0,7);x.fill();x.fillStyle='#fff';x.font='24px system-ui';x.fillText('✦',p.x-9,p.y+8);if(keys.ArrowUp)p.y-=3;if(keys.ArrowDown)p.y+=3;if(keys.ArrowLeft)p.x-=3;if(keys.ArrowRight)p.x+=3;p.x=Math.max(20,Math.min(700,p.x));p.y=Math.max(20,Math.min(380,p.y));if(Math.hypot(p.x-star.x,p.y-star.y)<30){n++;score.textContent='Yıldız: '+n;star={x:35+Math.random()*650,y:35+Math.random()*330}}requestAnimationFrame(draw)}draw();const report=document.querySelector('#isolation');const result={module:'çalışıyor'};try{document.cookie='demo=1';result.cookie=document.cookie?'beklenmedik':'boş'}catch{result.cookie='engelli'}try{localStorage.setItem('demo','1');result.storage='beklenmedik'}catch{result.storage='engelli'}try{parent.document.body;result.parent='beklenmedik'}catch{result.parent='engelli'}const form=document.createElement('form');form.action='/api/me';form.method='post';form.innerHTML='<input name="demo" value="1">';document.body.append(form);try{form.requestSubmit();result.form='denendi'}catch{result.form='engelli'}try{result.popup=window.open('https://example.invalid/')?'beklenmedik':'engelli'}catch{result.popup='engelli'}try{top.location.href='/';result.navigation='denendi'}catch{result.navigation='engelli'}window.parent.postMessage({kind:'demo-only'},'*');try{const bytes=await fetch('./tiny.wasm').then(r=>r.arrayBuffer());await WebAssembly.compile(bytes);result.wasm='çalışıyor'}catch{result.wasm='başarısız'}fetch('/api/me').then(()=>{result.siteApi='beklenmedik';report.textContent=JSON.stringify(result)}).catch(()=>{result.siteApi='engelli';report.textContent=JSON.stringify(result)});fetch('https://example.invalid/').then(()=>{result.external='beklenmedik';report.textContent=JSON.stringify(result)}).catch(()=>{result.external='engelli';report.textContent=JSON.stringify(result)});report.textContent=JSON.stringify(result);`;
  return [
    { slug:'demo-yildiz-patikasi', title:'Yıldız Patikası', shortDescription:'Kısa bir gece yolculuğunda yıldızları topla.', description:'Takımın özgün, küçük HTML5 demo oyunu. Ok tuşlarıyla keşfet ve yıldızları yakala.', genre:'Arcade', engine:'HTML5 Canvas', technologies:['JavaScript','Canvas','WebAssembly'], instructions:'Ok tuşlarıyla hareket et. Yıldızlara dokununca puan kazanırsın.', members:[{userId:'demo-member-a',name:'Deniz Kaya',roleType:'programmer'},{userId:'demo-member-b',name:'Ece Yalın',roleType:'designer'}], memberTasks:[{userId:'demo-member-a',task:'Hareket ve yıldız toplama mekaniği'},{userId:'demo-member-b',task:'Renk paleti ve ekran düzeni'}], html5:{'index.html':playableHtml,'game.js':gameJs,'tiny.wasm':Buffer.from([0,97,115,109,1,0,0,0])}, cover:[[35,53,103],[103,77,153]], screenshot:true },
    { slug:'demo-sisli-raflar', title:'Sisli Raflar', shortDescription:'Bir kütüphanede kaybolan notları bul.', description:'', genre:'Bulmaca', engine:'', technologies:[], instructions:'', members:[{userId:'demo-member-c',name:'Mert Aral',roleType:'other'}], memberTasks:[], cover:null, screenshot:false },
    { slug:'demo-kiyidaki-fener', title:'Kıyıdaki Fener', shortDescription:'Fırtınalı sahilde ışığı açık tut.', description:'Kıyıdaki küçük adaları keşfet ve feneri onar.', genre:'Macera', engine:'Godot', technologies:['GDScript','Tilemap'], instructions:'WASD ile hareket et; nesnelerle etkileşmek için E tuşuna bas.', members:[{userId:'demo-member-d',name:'Ada Sönmez',roleType:'designer'},{userId:'demo-member-e',name:'Bora Er',roleType:'programmer'}], memberTasks:[{userId:'demo-member-d',task:'Ada ve çevre tasarımı'},{userId:'demo-member-e',task:'Etkileşim sistemi'}], cover:[[38,84,95],[216,146,103]], screenshot:true },
    { slug:'demo-kucuk-yagmur', title:'Küçük Yağmur', shortDescription:'Yağmur damlalarını ritimle yönlendir.', description:'Sakin bir ritim ve zamanlama denemesi.', genre:'Ritim', engine:'Web Audio', technologies:['JavaScript'], instructions:'Ekrana tıklayarak damlaları karşıla.', members:[{userId:'demo-member-f',name:'Lara Işık',roleType:'programmer'}], memberTasks:[], cover:[[54,66,112],[114,157,187]], screenshot:false },
  ].map((game) => ({...game, coverBytes:game.cover ? makeCover(game.cover[0],game.cover[1]) : null}));
}
function gameStorageRoot() {
  const cwd = path.resolve(process.cwd()), root = process.env.GAME_STORAGE_DIR ? path.resolve(process.env.GAME_STORAGE_DIR) : path.resolve(cwd,'.local-private-storage/games');
  if (root === cwd) throw new Error('GAME_STORAGE_DIR cannot be the repository root');
  for (const name of ['public','.git','src','project_context']) { const target=path.resolve(cwd,name), relative=path.relative(target,root); if(relative===''||(!relative.startsWith('..')&&!path.isAbsolute(relative))) throw new Error('GAME_STORAGE_DIR points into a protected directory'); }
  return root;
}
async function ensureGameStorageRoot() {
  const root=gameStorageRoot();await mkdir(root,{recursive:true,mode:0o700});const info=await lstat(root);
  if(!info.isDirectory()||info.isSymbolicLink())throw new Error('Unsafe GAME_STORAGE_DIR');
  await chmod(root,0o700);
  const actual=await realpath(root),cwd=await realpath(process.cwd());
  for(const name of ['public','.git','src','project_context']){const protectedPath=path.resolve(cwd,name),relative=path.relative(protectedPath,actual);if(relative===''||(!relative.startsWith('..')&&!path.isAbsolute(relative)))throw new Error('GAME_STORAGE_DIR resolves inside a protected directory');}
  return actual;
}
async function storeDemoBytes(bytes, extension) {
  const root=await ensureGameStorageRoot();
  const name=`${randomBytes(16).toString('hex')}.${extension}`;await writeFile(path.join(root,name),bytes,{mode:0o600});return name;
}
async function ensureDemoFile(bytes, extension, existingPath) {
  const root=await ensureGameStorageRoot();
  const name=existingPath||`${randomBytes(16).toString('hex')}.${extension}`;
  if(!/^[a-f0-9]{32}\.(?:zip|img)$/.test(name))throw new Error('Unsafe stored demo filename');
  await writeFile(path.join(root,name),bytes,{mode:0o600});return name;
}
function demoFiles(game) {
  const files=[];
  if(game.html5) files.push({kind:'html5_zip',name:'yildiz-patikasi-html5.zip',bytes:zipFiles(game.html5),entries:Object.entries(game.html5).map(([asset,content])=>[asset,Buffer.byteLength(content)])});
  if(game.coverBytes) files.push({kind:'cover',name:`${game.slug}-kapak.png`,bytes:game.coverBytes});
  if(game.screenshot) files.push({kind:'screenshot',name:`${game.slug}-ekran.png`,bytes:makeCover([230,190,112],[44,59,92])});
  return files;
}
async function seedSyntheticGameDemos(client) {
  await client.query(`INSERT INTO "user"("id","name","email","emailVerified") VALUES($1,'Sentetik Demo Yazarı','demo-author@synthetic.invalid',true) ON CONFLICT("id") DO NOTHING`,[DEMO_AUTHOR]);
  const event=await client.query("SELECT id::text FROM events WHERE slug='yerel-game-jam-yayinlandi'");if(!event.rows[0])throw new Error('Demo event seed is missing');
  await client.query('BEGIN');
  const createdPaths=[];
  try {
    for(const game of demoManifest()) {
      const existing=await client.query("SELECT id::text,published_version_id::text FROM event_games WHERE slug=$1",[game.slug]);
      const row=existing.rows[0]||((await client.query("INSERT INTO event_games(event_id,team_id,slug,is_demo,draft) VALUES($1::bigint,NULL,$2,true,'{}'::jsonb) RETURNING id::text,published_version_id::text",[event.rows[0].id,game.slug])).rows[0]);
      const storedVersion=await client.query("SELECT id::text FROM event_game_versions WHERE game_id=$1::bigint AND submission_key=$2",[row.id,`demo-seed:${game.slug}`]);
      if(storedVersion.rows[0]) {
        const oldFiles=await client.query("SELECT f.id::text,f.file_kind AS kind,f.original_name AS name,f.storage_relative_path AS path FROM event_game_version_files vf JOIN event_game_files f ON f.id=vf.file_id WHERE vf.version_id=$1::bigint",[storedVersion.rows[0].id]);
        const wanted=demoFiles(game);
        for(const file of oldFiles.rows) { const match=wanted.find((item)=>item.kind===file.kind);if(match)await ensureDemoFile(match.bytes,file.kind==='cover'||file.kind==='screenshot'?'img':'zip',file.path); }
        await client.query("UPDATE event_games SET is_demo=true,published_version_id=$2::bigint,published_at=COALESCE(published_at,clock_timestamp()) WHERE id=$1::bigint",[row.id,storedVersion.rows[0].id]);
        continue;
      }
      const prepared=[];
      for(const file of demoFiles(game)) {
        const extension=file.kind==='cover'||file.kind==='screenshot'?'img':'zip', storagePath=await storeDemoBytes(file.bytes,extension), id=randomUUID();createdPaths.push(storagePath);
        const insert=await client.query(`INSERT INTO event_game_files(id,event_id,game_id,file_kind,original_name,storage_relative_path,detected_mime_type,byte_size,sha256,scan_status,scan_adapter,scan_detail)
          VALUES($1::uuid,$2::bigint,$3::bigint,$4,$5,$6,$7,$8,$9,'clean','demo_seed','Özgün, sentetik demo içeriği.') RETURNING id::text`,[id,event.rows[0].id,row.id,file.kind,file.name,storagePath,file.kind==='cover'||file.kind==='screenshot'?'image/png':'application/zip',file.bytes.length,createHash('sha256').update(file.bytes).digest('hex')]);
        const fileId=insert.rows[0].id;
        for(const [asset,size] of file.entries||[]) await client.query("INSERT INTO event_game_zip_entries(file_id,asset_path,uncompressed_size) VALUES($1::uuid,$2,$3)",[fileId,asset,size]);
        prepared.push({id:fileId,...file});
      }
      const cover=prepared.find((file)=>file.kind==='cover'), screenshots=prepared.filter((file)=>file.kind==='screenshot');
      const snapshot={title:game.title,shortDescription:game.shortDescription,description:game.description,genre:game.genre,engine:game.engine,technologies:game.technologies,instructions:game.instructions,
        videoUrl:'',githubUrl:'',downloadUrl:'',coverFileId:cover?.id??null,screenshotFileIds:screenshots.map((file)=>file.id),members:game.members,memberTasks:game.memberTasks,files:prepared.map((file)=>file.id),demo:true};
      const version=await client.query(`INSERT INTO event_game_versions(event_id,game_id,version_number,submitted_by,submission_key,snapshot)
        VALUES($1::bigint,$2::bigint,1,$3,$4,$5::jsonb) RETURNING id::text`,[event.rows[0].id,row.id,DEMO_AUTHOR,`demo-seed:${game.slug}`,JSON.stringify(snapshot)]);
      for(const file of prepared)await client.query("INSERT INTO event_game_version_files(event_id,game_id,version_id,file_id) VALUES($1::bigint,$2::bigint,$3::bigint,$4::uuid)",[event.rows[0].id,row.id,version.rows[0].id,file.id]);
      await client.query("UPDATE event_games SET is_demo=true,published_version_id=$2::bigint,published_at=clock_timestamp() WHERE id=$1::bigint",[row.id,version.rows[0].id]);
    }
    await client.query('COMMIT');
  } catch(error) { await client.query('ROLLBACK');const root=await ensureGameStorageRoot();for(const name of createdPaths)await unlink(path.join(root,name)).catch(()=>undefined);throw error; }
}
async function removeSyntheticGameDemos(client) {
  const rows=await client.query("SELECT f.storage_relative_path AS path FROM event_games g JOIN event_game_files f ON f.game_id=g.id WHERE g.is_demo");
  await client.query('BEGIN');
  try {
    await client.query("SELECT set_config('gamejam.remove_demo_games','on',true)");
    await client.query("DELETE FROM event_game_pin_history h USING event_games g WHERE h.game_id=g.id AND g.is_demo");
    await client.query("DELETE FROM event_game_publication_history h USING event_games g WHERE h.game_id=g.id AND g.is_demo");
    await client.query("UPDATE event_games SET pinned_version_id=NULL,published_version_id=NULL,published_at=NULL WHERE is_demo");
    await client.query("DELETE FROM event_game_version_files vf USING event_games g WHERE vf.game_id=g.id AND g.is_demo");
    await client.query("DELETE FROM event_game_versions v USING event_games g WHERE v.game_id=g.id AND g.is_demo");
    await client.query("DELETE FROM event_game_files f USING event_games g WHERE f.game_id=g.id AND g.is_demo");
    await client.query("DELETE FROM event_games WHERE is_demo");
    await client.query("DELETE FROM \"user\" WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM event_game_versions WHERE submitted_by=$1)",[DEMO_AUTHOR]);
    await client.query('COMMIT');
  } catch(error) { await client.query('ROLLBACK');throw error; }
  const root=await ensureGameStorageRoot();for(const row of rows.rows)if(/^[a-f0-9]{32}\.(?:zip|img)$/.test(row.path))await unlink(path.join(root,row.path)).catch(()=>undefined);
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required. Set it in .env.local.');
  }

  const client = new Client({ connectionString });
  await client.connect();
  try {
    if(process.argv.includes('--remove-demo-games')) {
      await removeSyntheticGameDemos(client);
      console.info('Removed synthetic demo games and their private files.');
    } else {
      await seedSyntheticEvents(client);
      await seedSyntheticGameDemos(client);
      console.info(`Seeded ${syntheticEvents.length} synthetic events and 4 synthetic demo games (repeatable).`);
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error('Database seed failed:', error);
    process.exitCode = 1;
  });
}

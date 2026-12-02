import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PDFDocument, StandardFonts, decodePDFRawStream } from 'pdf-lib';
import { jsPDF } from 'jspdf';
import sharp from 'sharp';
import { layoutCornerLabels, labelJsPdfPages, pageCustomerName } from '../src/services/pdfExportLabels.mjs';
import { orderPdfFileName, batcherExportBaseName } from '../src/services/pdfExportNames.mjs';
import { downloadOrderPdfs } from '../src/services/orderPdfDownloads.mjs';

test('filenames retain customer, Pacific purchase date, stock and multipart identity', () => {
  const order = { customer_name: 'Jane Smith', created_at: '2026-12-02T02:30:00Z' };
  assert.equal(orderPdfFileName(order, 'uuid/standard-part-2-of-3.pdf', 1, 4), 'Jane-Smith_2026-12-01_standard-part-2-of-3.pdf');
  assert.equal(orderPdfFileName(order, 'uuid/foil.pdf', 3, 4), 'Jane-Smith_2026-12-01_foil.pdf');
  assert.equal(orderPdfFileName(order, 'uuid/legacy.pdf', 1, 2), 'Jane-Smith_2026-12-01-part-2-of-2.pdf');
  assert.equal(orderPdfFileName({customer_name:'CON',created_at:'bad-date'},'a.pdf'), 'Customer-CON_date-unknown.pdf');
  assert.doesNotMatch(orderPdfFileName({customer_name:'../Jane: Smith\\Test',created_at:'2026-12-02'},'a.pdf'), /[<>:"/\\|?*]/);
});

test('Batcher filenames use purchase dates and ignore undated promo filler', () => {
  const pages=[{entries:[{card:{customerName:'Jane Smith',orderDate:'2026-12-02'}},{card:{customerName:'Jane Smith',isPromo:true}}]}];
  assert.equal(batcherExportBaseName(pages),'Jane-Smith_2026-12-02');
  pages[0].entries.push({card:{customerName:'John Smith',orderDate:'2026-12-01'}});
  assert.equal(batcherExportBaseName(pages),'Multiple-customers_2026-12-01_to_2026-12-02');
  assert.equal(pageCustomerName(pages[0]),'Jane Smith / John Smith');
});

test('same-name same-day orders receive distinct filenames and each download is recorded once', async () => {
  const saved=[], recorded=[];
  const rows=['11111111-a','22222222-b'].map(order_id=>({order_id,status:'completed',storage_path:order_id+'/standard.pdf',customer_name:'Jane Smith',order_created_at:'2026-12-02T12:00:00Z'}));
  await downloadOrderPdfs(rows,{createUrls:async p=>p,fetchFile:async()=>new Response('%PDF-test'),saveFile:async(_,name)=>saved.push(name),recordDownloaded:async ids=>{recorded.push(...ids);return []}});
  assert.equal(saved[0],'Jane-Smith_2026-12-02_standard.pdf');
  assert.equal(new Set(saved).size,2);
  assert.match(saved[1],/22222222/);
  assert.deepEqual(recorded,rows.map(row=>row.order_id));
});

test('all four labels fit around calibrated artwork and bars on front and back', async () => {
  const pdf=await PDFDocument.create(), font=await pdf.embedFont(StandardFonts.Helvetica);
  const pt=72/25.4;
  for(const back of [false,true]){
    const obstacles=[{x:7,y:back?184.4:60.4,width:3.3,height:60}];
    for(let i=0;i<18;i++)obstacles.push({x:9.5+i%6*69.6,y:back?304.8-(15.5+Math.floor(i/6)*98.4)-92:15.5+Math.floor(i/6)*98.4,width:67,height:92});
    const labels=layoutCornerLabels({width:457.2,height:304.8,customerName:'A very long customer name '.repeat(10),pageNumber:12,totalPages:36,obstacles,measureText:(t,s)=>font.widthOfTextAtSize(t,s)/pt});
    assert.equal(labels.length,4);
    for(const {box,text} of labels){
      assert.match(text,/12 of 36$/);
      assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=457.2&&box.y+box.height<=304.8);
      for(const b of obstacles)assert.ok(box.x+box.width<=b.x||box.x>=b.x+b.width||box.y+box.height<=b.y||box.y>=b.y+b.height);
    }
  }
});

// Execute the actual Batcher export handlers with fake artwork and UI effects.
// No customer storage, authentication service, or production worker is contacted.
const component=await fs.readFile(new URL('../src/components/BatcherPRO.jsx',import.meta.url),'utf8');
const testing=component.includes('const generatePrintSets =');
const jpeg=await sharp({create:{width:67,height:92,channels:3,background:'#d8e4ef'}}).jpeg().toBuffer();
const data='data:image/jpeg;base64,'+jpeg.toString('base64');
const config={orientation:'landscape',gridCols:6,gridRows:3,cardWidth:67,cardHeight:92,marginLeft:9.7,marginTop:15.5,gapHorizontal:2.6,gapVertical:6.4,backShiftX:0,backShiftY:0,flipBackPage:true,showRegMarks:true,printCutLines:true};
const cards=Array.from({length:37},(_,i)=>({url:data,customBack:i<36?data:null,spotMask:data,customerName:'Jane Smith',orderDate:'2026-12-02',orderId:'test-order'}));
const pages=[0,18,36].map(start=>({stock:'standard',config,customerName:'Jane Smith',entries:cards.slice(start,start+18).map(card=>({card}))}));
const streams=page=>{const c=page.node.Contents();const items=typeof c.size==='function'?Array.from({length:c.size()},(_,i)=>c.lookup(i)):[c];return items.map(item=>Buffer.from(decodePDFRawStream(item).decode()).toString()).join('\n')};

async function exportBatcher(name){
  const files=[], blobs=new Map();
  const start=component.indexOf('  const '+name+' = async');
  const end=component.indexOf('\n  };',start)+6;
  const handler=component.slice(start,end).replace(/^  const \w+ = /,'').replace(/;\s*$/,'');
  const noop=()=>{};
  const scope={jsPDF,labelJsPdfPages,pageCustomerName,batcherExportBaseName,config,customerPages:pages,frontImages:cards,backImage:null,cardsPerPage:18,PAGE_WIDTH_MM:457.2,PAGE_HEIGHT_MM:304.8,LOCKED_TARGET_DPI:1200,
    getConfigNum:key=>Number(config[key])||0,getSlotOffset:()=>({x:0,y:0}),sheetDimensions:()=>({width:457.2,height:304.8}),gridPosition:(c,r,w,h,l,t,gx,gy)=>({x:l+c*(w+gx),y:t+r*(h+gy)}),
    checkTeamAccess:async()=>{},teamAccess:false,processImageForPrintLocked:async()=>data,
    setGenerating:noop,setGenerationProgress:noop,setGenerationLabel:noop,setGenerationStartedAt:noop,
    setTimeout:fn=>{fn();return 0},alert:message=>{throw Error(message)},console,
    drawRegistrationBar:(doc,back)=>{const b={x:7,y:back?184.4:60.4,width:3.3,height:60};doc.rect(b.x,b.y,b.width,b.height,'F');return b},
    URL:{createObjectURL:blob=>{const key='blob:'+blobs.size;blobs.set(key,blob);return key},revokeObjectURL:noop},
    document:{createElement:()=>({click(){files.push({name:this.download,blob:blobs.get(this.href)})}}),body:{appendChild:noop,removeChild:noop}}
  };
  const fn=new Function(...Object.keys(scope),'return ('+handler+');')(...Object.values(scope));
  await fn(pages);
  assert.equal(files.length,1);
  return {name:files[0].name,bytes:new Uint8Array(await files[0].blob.arrayBuffer())};
}

for(const kind of ['generatePDF','generateSpotMaskPDF'])test(`actual Batcher ${kind} labels every physical page and uses customer/date filename`,async()=>{
  const output=await exportBatcher(kind), pdf=await PDFDocument.load(output.bytes);
  assert.match(output.name,/Jane-Smith_2026-12-02/);
  assert.equal(pdf.getPageCount(),5,'two duplex sheets and one front-only sheet');
  pdf.getPages().forEach((page,i)=>{
    const text=streams(page);
    assert.equal((text.match(new RegExp('Jane Smith - '+(i+1)+' of 5','g'))||[]).length,4);
    if(kind==='generatePDF')assert.equal((text.match(/\bDo\b/g)||[]).length,i<4?18:1,'card artwork count is unchanged');
  });
  const dir=new URL('../../output/pdf-export-updates-20261202/samples/',import.meta.url);
  await fs.mkdir(dir,{recursive:true});
  await fs.writeFile(new URL((testing?'testing-':'production-')+output.name,dir),output.bytes);
});

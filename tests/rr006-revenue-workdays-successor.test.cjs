'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const rules=fs.readFileSync(path.join(__dirname,'..','firestore.rules'),'utf8');
const start=html.indexOf('function parseRevenueWorkDays('),end=html.indexOf('function renderTeamGoalInputs()',start);
assert(start>=0&&end>start);
const context=vm.createContext({});
vm.runInContext(html.slice(start,end),context,{timeout:1000});
const plain=v=>JSON.parse(JSON.stringify(v));
const parse=(...v)=>plain(context.parseRevenueWorkDays(...v));
const plan=(...v)=>plain(context.buildRevenueDailyPlan(...v));
const cases=[
['valid dates',()=>assert.deepEqual(parse('20','10'),{plannedWorkDays:20,elapsedWorkDays:10})],
['legacy blank',()=>assert.deepEqual(parse('',''),{plannedWorkDays:null,elapsedWorkDays:null})],
['partial input',()=>assert.equal(parse('20',''),null)],
['zero scheduled',()=>assert.equal(parse('0','0'),null)],
['too many days',()=>assert.equal(parse('32','1'),null)],
['elapsed overflow',()=>assert.equal(parse('20','21'),null)],
['fraction',()=>assert.equal(parse('1.5','0'),null)],
['negative',()=>assert.equal(parse('20','-1'),null)],
['required revenue',()=>assert.deepEqual(plan(2000000,800000,20,10),{planned:20,elapsed:10,days:10,initial:100000,remaining:1200000,required:120000})],
['met on last day',()=>assert.deepEqual(plan(100,101,3,3),{planned:3,elapsed:3,days:0,initial:34,remaining:0,required:0})],
['missed on last day',()=>assert.deepEqual(plan(100,50,3,3),{planned:3,elapsed:3,days:0,initial:34,remaining:50,required:null})],
['legacy missing',()=>assert.equal(plan(100,0,null,null),null)],
['bad elapsed',()=>assert.equal(plan(100,0,20,21),null)],
['negative revenue',()=>assert.equal(plan(100,-1,20,1),null)],
['round up',()=>assert.deepEqual(plan(100,99,3,1),{planned:3,elapsed:1,days:2,initial:34,remaining:1,required:1})],
['single permitted finance renderer',()=>{const anchor='if (\n    canCurrentUserViewRevenueForTeam(\n      team.id\n    )\n  ) {\n\n    const revenueGoalProgress';assert(html.includes(anchor));assert.equal(html.split('dailyRevenueSummary.textContent').length,2);assert(html.indexOf('dailyRevenueSummary.textContent')>html.indexOf(anchor));}],
['rules optional pair and existing gates',()=>{const a=rules.slice(rules.indexOf('match /revenueGoals/{goalId}'));assert(a.includes("!data.keys().hasAny(['plannedWorkDays', 'elapsedWorkDays'])"));assert(a.includes('data.elapsedWorkDays <= data.plannedWorkDays'));assert.equal(a.split('&& validRevenueWorkDays(request.resource.data)').length,3);assert.equal(a.split('!activeSecondaryPartnerContext()').length,4);assert(a.includes('allow delete: if false'));}],
['original login markup, password flow and startup remain exact; approved resume is separately tested',()=>{
 const hash=s=>{let h=2166136261;for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619)>>>0;return h.toString(16).padStart(8,'0')};
 for(const [a,b,expected] of [["<main id=\"authScreen\">","</main>","f686aa50"],["async function login()","authButton.onclick","9d04c3ad"],["const auth =\n  getAuth(app);","auth.languageCode =","197427c7"]]){const i=html.indexOf(a),j=html.indexOf(b,i+a.length);assert(i>=0&&j>i);assert.equal(hash(html.slice(i,j)),expected);}
 assert(html.includes('await ticket.user.getIdToken(true);'));
 assert(html.includes('nicoResumeScope()!==ticket.scope'));
 assert(html.includes('now-ticket.start<300000'));
}]
];
for(const [name,run] of cases)test(name,run);

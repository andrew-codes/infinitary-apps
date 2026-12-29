// Settings → Projects (components/projects/): one list box: a line per project that says only how
// it differs from a new project and opens the project's own page (components/projects/ProjectPage),
// Add project, and the projects folder on one line under it. Sign-ins are in Settings → Integrations, never here. All data is fake; nothing is
// cloned or created.
(()=>{
const NS=window.InfinitaryDesignSystem_94f559;
const {Button,Input,Switch}=NS;
const {GroupedPills}=window.GroupedPills;
const label={fontSize:"var(--text-xs)",fontWeight:500,letterSpacing:"var(--tracking-label)",textTransform:"uppercase",color:"var(--fg-3)"};
const intro={fontSize:"var(--text-sm)",color:"var(--fg-3)",margin:"6px 0 14px"};
const box={background:"var(--bg-1)",border:"1px solid var(--line-1)",borderRadius:"var(--radius-m)"};
const mono={fontFamily:"var(--font-mono)",fontSize:"var(--text-xs)",color:"var(--fg-3)"};
const quiet={fontSize:"var(--text-sm)",color:"var(--fg-3)"};
const plus=<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M5 12h14M12 5v14"/></svg>;
const chevron=<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>;
const backChevron=<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>;
const DEFAULT_FOLDER="~/Library/Application Support/infinitary/fleet";
const DELIVERY=[{value:"local-only",label:"local merge"},{value:"direct-pr",label:"pull requests"}];
const CARE=[{value:"quick",label:"Quick"},{value:"standard",label:"Default"},{value:"reviewed",label:"Careful"}];
const autonomyWords=(p)=>p.autonomy?"Merges on its own":"Asks first";
const inFolder=(p,folder)=>p.path===folder||p.path.startsWith(`${folder}/`);
// What a project's line says after the name: only what differs from a new project.
const rowWords=(p,folder)=>p.personal?["builds in place"]:[
  !inFolder(p,folder)&&"linked",
  p.delivery==="local-only"&&"local merge",
  p.autonomy&&"merges on its own",
  p.rigor==="quick"&&"Quick care",
  p.rigor==="reviewed"&&"Careful care",
].filter(Boolean);
const REPOS=[{name:"octo/website",added:true},{name:"octo/notes",private:true},{name:"octo/design-site"}];

// Projects folder (components/projects/ProjectsFolder): one line under Add project.
function ProjectsFolderLine({folder,setFolder}){
  const custom=folder!==DEFAULT_FOLDER;
  return <div style={{display:"flex",alignItems:"center",gap:8,padding:"0 18px 14px",minWidth:0,fontSize:"var(--text-sm)"}}>
    <span style={{color:"var(--fg-3)",whiteSpace:"nowrap"}}>New projects go in</span>
    <span title={folder} style={{...mono,color:"var(--fg-2)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",minWidth:0}}>{folder}</span>
    {!custom&&<span style={{...mono}}>default</span>}
    <Button variant="ghost" size="sm" onClick={()=>setFolder("~/code")}>Choose folder</Button>
    {custom&&<Button variant="ghost" size="sm" onClick={()=>setFolder(DEFAULT_FOLDER)}>Use default</Button>}
  </div>;
}

function PolicyRow({title,description,control}){
  return <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,padding:"10px 0",borderTop:"1px solid var(--line-1)",flexWrap:"wrap"}}>
    <div style={{minWidth:0}}>
      <div style={{fontSize:"var(--text-sm)",fontWeight:500,color:"var(--fg-1)"}}>{title}</div>
      <div style={{fontSize:"var(--text-xs)",color:"var(--fg-3)"}}>{description}</div>
    </div>
    {control}
  </div>;
}

// Remove project (components/projects/RemoveProject): one question in place, Cancel first.
function RemoveLine({project,onRemove}){
  const [asking,setAsking]=React.useState(false);
  const cancel=React.useRef(null);
  React.useEffect(()=>{if(asking&&cancel.current)cancel.current.querySelector("button").focus();},[asking]);
  return <PolicyRow title={`Remove ${project.name}`}
    description={asking?`Remove ${project.name}? Its folder stays at ${project.path}, and its finished tasks stay readable.`:"Takes it off this list. Its folder and finished tasks stay."}
    control={asking
      ?<span ref={cancel} style={{display:"flex",gap:8}}><Button variant="secondary" size="sm" onClick={()=>setAsking(false)}>Cancel</Button><Button variant="danger" size="sm" onClick={onRemove}>Remove</Button></span>
      :<Button variant="danger" size="sm" aria-label={`Remove ${project.name}`} onClick={()=>setAsking(true)}>Remove</Button>}/>;
}

// One project's line in the list: its name, the quiet words, and a chevron to its page.
function ProjectLine({project,folder,onOpen}){
  const p=project;
  const words=rowWords(p,folder);
  return <div style={{borderBottom:"1px solid var(--line-1)"}}>
    <button type="button" data-project-line={p.id} onClick={onOpen} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,width:"100%",padding:"12px 18px",background:"transparent",border:"none",cursor:"pointer",textAlign:"left",color:"inherit",font:"inherit"}}>
      <span style={{display:"flex",alignItems:"baseline",gap:12,minWidth:0}}>
        <span style={{fontFamily:"var(--font-mono)",fontSize:"var(--text-sm)",color:"var(--fg-1)",whiteSpace:"nowrap"}}>{p.name}</span>
        {words.length>0&&<span style={{...mono,whiteSpace:"nowrap"}}>{words.join(" · ")}</span>}
        {!p.personal&&!inFolder(p,folder)&&<span style={{...mono,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",minWidth:0}}>{p.path}</span>}
      </span>
      <span style={{display:"inline-flex",color:"var(--fg-3)",flexShrink:0}}>{chevron}</span>
    </button>
  </div>;
}

const groupLabel={...label,margin:"16px 0 4px"};
const stripTab=(selected)=>({padding:"8px",marginBottom:-1,border:0,borderBottom:`2px solid ${selected?"var(--accent)":"transparent"}`,background:"transparent",fontFamily:"var(--font-mono)",fontSize:"var(--text-sm)",color:selected?"var(--fg-1)":"var(--fg-3)",cursor:selected?"default":"pointer"});

// One project's page (components/projects/ProjectPage): Back, the heading, the Project box with
// its Name, then one Repositories panel whose strip of tabs stays in view while the page scrolls.
function ProjectPage({project,onBack,onPatch,onRemove}){
  const p=project;
  const back=React.useRef(null);
  const [adding,setAdding]=React.useState(false);
  React.useEffect(()=>{back.current?.querySelector("button")?.focus();},[]);
  const onKeyDown=(e)=>{if(e.key==="Escape"&&!e.defaultPrevented){e.stopPropagation();onBack();}};
  const changes=<>
    <PolicyRow title={p.personal?"Workspace":"Where changes go"}
      description={p.personal?"Builds in place: no working copy and no pull request.":"Offered as a pull request where the project lives, or merged locally with no pull request."}
      control={p.personal?<span style={quiet}>builds in place</span>
        :<GroupedPills name="Where changes go" htmlName={`delivery-${p.id}`} value={p.delivery} options={DELIVERY} onChange={(delivery)=>onPatch({delivery})}/>}/>
    <PolicyRow title="Ask before merging"
      description={p.personal?"Builds in place. Work that passes the checks is written as soon as it is done.":p.autonomy?"Work that passes the checks may merge without asking you.":"Finished work waits for your word."}
      control={p.personal?<span style={quiet}>{autonomyWords(p)}</span>
        :<span style={{display:"flex",alignItems:"center",gap:10}}><span style={{fontSize:"var(--text-base)",color:"var(--fg-1)"}}>{autonomyWords(p)}</span><Switch checked={!p.autonomy} onChange={(asksFirst)=>onPatch({autonomy:!asksFirst})}/></span>}/>
    <PolicyRow title="Care"
      description={p.personal?"Nothing here passes through a gate.":"The standing care for every task here."}
      control={p.personal?<span style={quiet}>none</span>
        :<GroupedPills name="Care" htmlName={`rigor-${p.id}`} value={p.rigor} options={CARE} onChange={(rigor)=>onPatch({rigor})}/>}/>
  </>;
  return <div onKeyDown={onKeyDown}>
    <span ref={back} style={{display:"inline-block",marginLeft:-12,marginBottom:8}}><Button variant="ghost" size="sm" icon={backChevron} onClick={onBack}>Projects</Button></span>
    <div style={{display:"flex",alignItems:"baseline",gap:12,marginBottom:14}}>
      <h2 style={{margin:0,fontSize:"var(--text-md)",fontWeight:500,fontFamily:"var(--font-mono)",color:"var(--fg-1)"}}>{p.name}</h2>
      {!p.personal&&<span style={mono}>{p.key} · 1 repository</span>}
    </div>
    {p.personal?<div style={{...box,padding:"0 18px"}}>{changes}</div>:<>
      <div style={groupLabel}>Project</div>
      <div style={{...box,padding:"0 18px"}}>
        <PolicyRow title="Name" description="Renames the project and its folder's name here." control={<span style={{display:"flex",gap:8}}><Input mono aria-label="Project name" value={p.name} onChange={()=>{}}/><Button variant="secondary" size="sm" disabled>Save</Button></span>}/>
      </div>
      <div style={groupLabel}>Repositories</div>
      <div style={box}>
        <div style={{position:"sticky",top:0,zIndex:1,display:"flex",alignItems:"flex-end",flexWrap:"wrap",gap:4,padding:"4px 12px 0",background:"var(--bg-1)",borderBottom:"1px solid var(--line-1)",borderRadius:"var(--radius-m) var(--radius-m) 0 0"}}>
          <div role="tablist" aria-label="Repositories" style={{display:"flex",flexWrap:"wrap",gap:4}}>
            <button type="button" role="tab" aria-selected={!adding} tabIndex={0} onClick={()=>setAdding(false)} style={stripTab(!adding)}>{p.name}</button>
          </div>
          <button type="button" aria-expanded={adding} onClick={()=>setAdding(a=>!a)} style={{...stripTab(adding),fontFamily:"inherit",display:"inline-flex",alignItems:"center",gap:4}}>{plus}Add a repository</button>
        </div>
        <div role="tabpanel" style={{padding:"0 18px 12px"}}>
          {adding?<div style={{padding:"12px 0"}}>
            <p style={{...quiet,margin:"0 0 8px"}}>A repository added here joins {p.name}, and its tasks take the task key {p.key}.</p>
            <Button variant="ghost" size="sm" onClick={()=>setAdding(false)}>Cancel</Button>
          </div>:<>
            <div style={groupLabel}>Changes</div>
            {changes}
            <div style={groupLabel}>Details</div>
            <PolicyRow title="Folder" description="Move the folder first, then enter its new location. Its open tasks come with it." control={<span style={{...mono,color:"var(--fg-2)"}}>{p.path}</span>}/>
            <RemoveLine project={p} onRemove={onRemove}/>
          </>}
        </div>
      </div>
    </>}
  </div>;
}

// Add project (components/projects/AddProject): chips, and a form below the same row, never a modal.
function AddProjectRow({folder,signedIn,onAdd}){
  const [form,setForm]=React.useState(null);
  const [name,setName]=React.useState("");
  const [search,setSearch]=React.useState("");
  const [link,setLink]=React.useState("");
  const [taskKey,setTaskKey]=React.useState("");
  const [added,setAdded]=React.useState(new Set(REPOS.filter(r=>r.added).map(r=>r.name)));
  const chip=(text,onClick)=><Button variant="secondary" size="sm" icon={plus} style={{borderRadius:"var(--radius-pill)"}} onClick={onClick}>{text}</Button>;
  const formLabel={display:"block",fontSize:"var(--text-sm)",color:"var(--fg-2)",marginBottom:8};
  const clone=(full)=>{setAdded(s=>new Set([...s,full]));onAdd({name:full.split("/")[1],path:`${folder}/${full.split("/")[1]}`,setup:"cloned",lives:"on GitHub",delivery:"direct-pr",autonomy:false,rigor:"standard"});};
  return <div>
    <div style={{display:"flex",alignItems:"center",flexWrap:"wrap",gap:10,padding:"12px 18px"}}>
      <span style={label}>Add project</span>
      {chip("Folder on this computer",()=>{setForm(null);onAdd({name:"notes",path:"~/code/notes",setup:"linked",delivery:"local-only",autonomy:false,rigor:"standard"});})}
      {chip("GitHub repo",()=>setForm("repo"))}
      {chip("New project",()=>setForm("new"))}
      <label style={{display:"flex",alignItems:"center",gap:8,marginLeft:"auto",fontSize:"var(--text-sm)",color:"var(--fg-2)"}}>Task key
        <Input mono value={taskKey} placeholder="From its name" onChange={(e)=>setTaskKey(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,4))} style={{width:"calc(13ch + 26px)",padding:"6px 12px",fontSize:"var(--text-sm)"}}/>
      </label>
    </div>
    {taskKey&&<p style={{...quiet,margin:"0 18px 12px"}}>Tasks in the next project you add are numbered {taskKey}-1, {taskKey}-2 and so on.</p>}
    {form&&<div style={{padding:"12px 18px 14px",borderTop:"1px solid var(--line-1)"}}>
      {form==="new"&&<form onSubmit={(e)=>{e.preventDefault();if(!name.trim())return;onAdd({name:name.trim(),path:`${folder}/${name.trim()}`,setup:"created",delivery:"local-only",autonomy:false,rigor:"standard"});setName("");setForm(null);}}>
        <label htmlFor="mock-new-project" style={formLabel}>Name</label>
        <div style={{display:"flex",gap:8}}>
          <Input id="mock-new-project" mono value={name} onChange={(e)=>setName(e.target.value)} style={{flex:1}}/>
          <Button type="submit" size="sm" disabled={!name.trim()}>Start project</Button>
        </div>
        <p style={{...quiet,margin:"8px 0 0"}}>An empty project in {folder}. Its changes merge on this computer; you can change that on its page.</p>
      </form>}
      {form==="repo"&&<div>
        {signedIn&&<div style={{marginBottom:12}}>
          <p style={{...formLabel,margin:"0 0 8px"}}>Your GitHub repos</p>
          <Input aria-label="Find a repo" placeholder="Find a repo" value={search} onChange={(e)=>setSearch(e.target.value)}/>
          {REPOS.filter(r=>r.name.includes(search.toLowerCase())).map(r=><div key={r.name} style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,padding:"8px 0",borderBottom:"1px solid var(--line-1)"}}>
            <span style={{fontFamily:"var(--font-mono)",fontSize:"var(--text-sm)",color:"var(--fg-1)"}}>{r.name}{r.private&&<span style={{fontFamily:"var(--font-ui)",color:"var(--fg-3)"}}> · private</span>}</span>
            {added.has(r.name)?<span style={quiet}>added</span>:<Button variant="secondary" size="sm" onClick={()=>clone(r.name)}>Add</Button>}
          </div>)}
        </div>}
        <form onSubmit={(e)=>{e.preventDefault();const m=link.trim().match(/github\.com\/([^/]+\/[^/]+)/);if(m){clone(m[1]);setLink("");}}}>
          <label htmlFor="mock-project-link" style={formLabel}>{signedIn?"Or paste a":"Paste a"} GitHub link</label>
          <div style={{display:"flex",gap:8}}>
            <Input id="mock-project-link" mono placeholder="https://github.com/owner/project" value={link} onChange={(e)=>setLink(e.target.value)} style={{flex:1}}/>
            <Button type="submit" size="sm" disabled={!link.trim()}>Add</Button>
          </div>
        </form>
      </div>}
      <div style={{display:"flex",justifyContent:"flex-end",marginTop:8}}><Button variant="ghost" size="sm" onClick={()=>setForm(null)}>Close</Button></div>
    </div>}
  </div>;
}

function ProjectsTab(){
  // GitHub is signed in, in Integrations, so Add project lists its repositories.
  const signedIn=true;
  const [folder,setFolder]=React.useState(DEFAULT_FOLDER);
  const [projects,setProjects]=React.useState([
    {id:"website",key:"WEB",name:"website",path:`${DEFAULT_FOLDER}/website`,setup:"cloned",lives:"on GitHub",delivery:"direct-pr",autonomy:false,rigor:"standard"},
    {id:"api",key:"API",name:"api",path:"~/code/api",setup:"linked",delivery:"local-only",autonomy:true,rigor:"quick"},
    {id:"personal",name:"personal",path:`${DEFAULT_FOLDER}/personal`,setup:"created",personal:true,autonomy:true}
  ]);
  // The open project's page, or null for the list; Settings opens on the list.
  const [openId,setOpenId]=React.useState(null);
  const patch=(id,changes)=>setProjects(list=>list.map(p=>p.id===id?{...p,...changes}:p));
  const add=(project)=>{
    const existing=projects.find(p=>p.name===project.name);
    if(existing){setOpenId(existing.id);return;}
    const id=project.name;
    setProjects(list=>[...list,{...project,id,key:id.slice(0,3).toUpperCase()}]);setOpenId(id);
  };
  const open=projects.find(p=>p.id===openId);
  if(open) return <ProjectPage key={open.id} project={open} onBack={()=>setOpenId(null)}
    onPatch={(changes)=>patch(open.id,changes)}
    onRemove={()=>{setProjects(list=>list.filter(x=>x.id!==open.id));setOpenId(null);}}/>;
  return <div>
    <div style={label}>Projects</div>
    <div style={intro}>Add a project here or ask your first mate, and open one to change how it works. A line says only what is set differently from a new project, which is offered as pull requests where it lives, waits for your word before merging, takes Default care and runs on a computer chosen automatically.</div>
    <div style={{...box,overflow:"hidden"}}>
      {projects.map(p=><ProjectLine key={p.id} project={p} folder={folder} onOpen={()=>setOpenId(p.id)}/>)}
      <AddProjectRow folder={folder} signedIn={signedIn} onAdd={add}/>
      <ProjectsFolderLine folder={folder} setFolder={setFolder}/>
    </div>
  </div>;
}
window.FM_ProjectsTab=ProjectsTab;
})();

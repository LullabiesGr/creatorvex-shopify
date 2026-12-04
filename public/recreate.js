const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
const field = (s, n) => {
  const l = el("label", null, "admin-field");
  l.append(el("span", s), n);
  return l;
};
function input(type, value = "") {
  const n = el("input");
  n.type = type;
  if (type !== "file") n.value = value;
  else n.accept = "video/mp4";
  return n;
}
function select(items) {
  const n = el("select");
  for (const [v, t] of items) {
    const o = el("option", t);
    o.value = v;
    n.append(o);
  }
  return n;
}
function player(url, libraryReference = false) {
  const v = el("video");
  v.preload = "none";
  v.playsInline = true;
  v.controls = true;
  if (libraryReference) v.setAttribute("controlslist", "nodownload");
  v.src = url;
  return v;
}
// No MP4 source is attached to a library card before an explicit click.
function libraryPreview(v){
  const root=el("div",null,"rc-video-preview"),play=el("button",null,"rc-preview-play");
  root.style.cssText="position:relative;min-width:0;width:100%;aspect-ratio:9/16;max-height:300px;background:#171717;border-radius:8px;overflow:hidden";
  play.type="button";play.setAttribute("aria-label","Play "+(v.title||"reference video"));
  play.style.cssText="display:grid;place-items:center;position:absolute;inset:0;width:100%;height:100%;border:0;background:#171717;color:white;cursor:pointer;padding:0";
  if(v.poster){const img=el("img");img.alt="";img.loading="lazy";img.decoding="async";img.style.cssText="width:100%;height:100%;object-fit:contain;position:absolute;inset:0";img.addEventListener("error",()=>img.remove(),{once:true});img.src=v.poster;play.append(img)}
  const label=el("span","▶ Play");label.style.cssText="z-index:1;background:rgba(0,0,0,.7);padding:9px 13px;border-radius:6px;color:white";play.append(label);root.append(play);
  play.addEventListener("click",()=>{
    const video=player(v.url,true);
    video.style.cssText="display:block;width:100%;height:100%;object-fit:contain";
    video.setAttribute("aria-label",v.title||"Reference video");
    for(const other of document.querySelectorAll(".rc-video-preview video"))other.pause();
    video.addEventListener("play",()=>{for(const other of document.querySelectorAll(".rc-video-preview video"))if(other!==video)other.pause()});
    root.replaceChildren(video);video.play().catch(()=>{});
  },{once:true});
  return root;
}
function renderPaged(rows,list,render){
  let offset=0;
  function next(){
    const end=Math.min(offset+12,rows.length);
    for(;offset<end;offset++)render(rows[offset]);
    if(offset<rows.length){const more=el("button","Load more ("+(rows.length-offset)+")","admin-secondary");more.type="button";more.onclick=()=>{more.remove();next()};list.append(more)}
  }
  next();
}
function action(label, fn, status, polaris = false) {
  const b = polaris ? el("s-button", label) : el("button", label, "admin-secondary");
  if (polaris) b.setAttribute("variant", "secondary");
  b.type = "button";
  b.onclick = async () => {
    if (b.disabled) return;
    b.disabled = true;
    status.textContent = "";
    try {
      await fn();
    } catch (e) {
      status.textContent = e.message;
    } finally {
      b.disabled = false;
    }
  };
  return b;
}
async function upload(path, file, meta) {
  if (!file || file.size > 15 * 1024 * 1024)
    throw Error("Choose an MP4 up to 15 MiB.");
  const r = await fetch("/api/" + path, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + (await window.shopify.idToken()),
      "Content-Type": "video/mp4",
      ...(meta
        ? { "X-Recreate-Metadata": encodeURIComponent(JSON.stringify(meta)) }
        : {}),
    },
    body: file,
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || "Upload failed.");
  try { const toast = window.shopify?.toast; if (typeof toast?.show === "function") { const result = toast.show(path.startsWith("admin/") ? "Reference published" : "Reference video uploaded", {duration:3500}); if (result && typeof result.catch === "function") result.catch(()=>{}); } } catch {}
  return data;
}
function promptPanel(api,path,status,{edit=false,onEdit}={}){
  const root=el("div",null,"rc-details"), content=el("div",null,"rc-details");
  const show=action("View prompt",async()=>{
    if(content.childNodes.length){content.hidden=!content.hidden;return;}
    const r=await api(path);
    if(!root.isConnected)return;
    if(!r.prompt){content.append(el("p","Original prompt was not recorded for this older video."));return;}
    const title=el("strong",r.kind==="original_shared_prompt"?"Original prompt · shared by the creator":r.kind==="recreation_instructions"?"Default recreation prompt · not the original source prompt":"Prompt used for this generation");
    const text=el("pre",r.prompt);text.style.cssText="white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;font-size:13px;margin:0";
    const copy=action("Copy prompt",async()=>{await navigator.clipboard.writeText(r.prompt);status.textContent="Prompt copied."},status,true);
    content.append(title,text,copy);
    if(edit){
      const area=el("textarea");area.value=r.direction||"";area.maxLength=2000;area.rows=4;
      area.style.cssText="width:100%;box-sizing:border-box;resize:vertical";
      area.addEventListener("input",()=>onEdit(area.value));
      if(r.kind==="original_shared_prompt")content.append(action("Use original prompt as base",()=>{if(r.prompt.length>2000)throw Error("Original prompt exceeds 2000 characters. Copy and shorten it before editing.");area.value=r.prompt;onEdit(area.value);},status,true));
      content.append(field("Edit creative direction (optional)",area),el("small","Adapt original product names and details to your own product. Product fidelity and content safety instructions remain mandatory."));
    }
  },status,true);
  root.append(show,content);return root;
}
export function jobPrompt(card,job,api,openPlans){
  const status=el("p");status.setAttribute("role","status");
  const root=el("div");card.append(root,status);
  api("recreate/access").then(plan=>{
    if(!root.isConnected)return;
    if(plan.pro)root.append(promptPanel(api,"recreate/jobs/"+job.id+"/prompt",status));
    else if(plan.available)root.append(action("View prompt · Pro",openPlans,status,true));
  }).catch(()=>{});
}
export function studio(root, p, api, onJob, openPlans, changeProduct, initialReference = null) {
  const shell = el("section", null, "rc-studio"),
    tabs = el("div", null, "rc-toolbar"),
    list = el("div", null, "rc-library"),
    config = el("div", null, "rc-settings"),
    status = el("p");
  status.setAttribute("role", "status");
  root.replaceChildren(shell);
  const heading = el("div", null, "rc-header");
  const product = el("div", null, "rc-product");
  product.append(el("s-heading", "Recreate"), el("s-text", p.title));
  heading.append(product, action("Change product", changeProduct, status, true));
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "Reference video filters");
  shell.append(heading, tabs, list, config, status);
  const access = api("recreate/access").catch(() => ({pro:false,available:false}));
  let revision = 0;
  function choose(v) {
    function setting(label, values, initial) {
      const field = el("s-select");
      field.setAttribute("label", label);
      for (const value of values) {
        const option = el("s-option", value);
        option.setAttribute("value", value);
        if (value === initial) option.setAttribute("selected", "");
        field.append(option);
      }
      field.value = initial;
      return field;
    }
    const duration = setting("Duration (seconds)", Array.from({length:27}, (_,i)=>String(i+4)), "10");
    const resolution = setting("Resolution", ["480p","720p","1080p"], "720p");
    const ratio = setting("Aspect ratio", ["9:16","16:9","1:1","4:3","3:4","21:9"], "9:16");
    const cost = el("s-badge"), photos = el("div",null,"recreate-photos"), controls = el("div",null,"rc-fields");
    for (const src of p.images) {
      const i = el("img");
      i.src = src;
      i.alt = p.title;
      photos.append(i);
    }
    let key = crypto.randomUUID(), directionOverride;
    const amount = () =>
      Math.ceil(
        Number(duration.value) *
          { "480p": 2.5, "720p": 4, "1080p": 9 }[resolution.value],
      );
    const generate = action(
      "Generate Video",
      async () => {
        if (!Number.isInteger(Number(duration.value)) || Number(duration.value)<4 || Number(duration.value)>30)
          throw Error("Choose 4–30 whole seconds.");
        const request = {
          productId: p.id,
          images: p.images,
          referenceId: v.id,
          duration: Number(duration.value),
          resolution: resolution.value,
          aspectRatio: ratio.value,
          expectedCredits: amount(),
          idempotencyKey: key,
          ...(directionOverride!==undefined?{direction:directionOverride}:{}),
        };
        const progress = el("div", null, "progress");
        progress.append(
          el("s-spinner"),
          el("p", "Submitting your Recreate video…"),
        );
        config.append(progress);
        try {
          const j = await api("recreate/jobs", request);
          if (shell.isConnected) await onJob(j.id);
        } finally {
          progress.remove();
        }
      },
      status, true,
    );
    generate.setAttribute("variant", "primary");
    const update = () => {
      key = crypto.randomUUID();
      cost.textContent = amount() + " credits";
    };
    duration.onchange = resolution.onchange = ratio.onchange = update;
    update();
    controls.append(duration, resolution, ratio);
    const section = el("s-section");
    section.setAttribute("heading", v.title || "Your reference");
    const layout = el("div",null,"rc-config-layout"), details = el("div",null,"rc-details"), footer = el("div",null,"rc-toolbar");
    footer.append(cost,generate);
    details.append(controls,el("s-heading","Product reference photos"),photos);
    const promptSlot=el("div");details.append(promptSlot,footer);
    access.then(plan=>{if(!promptSlot.isConnected)return;if(plan.pro)promptSlot.append(promptPanel(api,"recreate/library/"+v.id+"/prompt",status,{edit:true,onEdit:value=>{directionOverride=value;update()}}));else if(plan.available)promptSlot.append(action("View prompt · Pro",openPlans,status,true));});
    layout.append(v.kind==="featured"||v.kind==="community"?libraryPreview(v):player(v.url),details);
    section.append(layout);config.replaceChildren(section);
    config.scrollIntoView({ block: "nearest" });
  }
  async function filter(f) {
    const rev = ++revision;
    shell.querySelector(".library-plan-note")?.remove();
    config.replaceChildren();
    list.replaceChildren();
    status.textContent = "";
    for (const b of tabs.children) {
      const selected = b.dataset.filter === f;
      b.setAttribute("aria-pressed", String(selected));
      b.setAttribute("variant", selected ? "primary" : "secondary");
    }
    if (f === "upload") {
      const section = el("s-section");
      section.setAttribute("heading","Upload your reference");
      const form = el("div",null,"rc-details"), file = el("s-drop-zone"), rights = el("s-checkbox"), name = el("s-text");
      file.setAttribute("accept","video/mp4,.mp4");
      file.setAttribute("label","Choose or drop an MP4 · up to 15 MiB and 60 seconds");
      file.onchange = () => { name.textContent = file.files?.[0]?.name || ""; };
      file.addEventListener("droprejected",()=>{status.textContent="Choose an MP4 video.";});
      rights.setAttribute("label","I have the rights to use this video as a reference.");
      const use = action("Use uploaded video",async()=>{
        if (!rights.checked) throw Error("Confirm your rights to this video.");
        const v=await upload("recreate/upload?rights=yes",file.files?.[0]);
        if (rev===revision) choose(v);
      },status,true);
      use.setAttribute("variant","primary");
      form.append(file,name,rights,use);section.append(form);list.append(section);
      return;
    }
    const [rows,plan] = await Promise.all([api("recreate/library?filter=" + f),access]);
    if (rev !== revision) return;
    renderPaged(rows,list,v=>{
      const use = action("Recreate with my product", () => choose(v), status, true);
      use.disabled = !plan.pro;
      const card = el("s-section"), body = el("div", null, "rc-card"), meta = el("div",null,"rc-meta");
      meta.append(el("s-badge",v.category),el("s-text",Number(v.seconds).toFixed(1)+"s"));
      body.append(
        libraryPreview(v),
        el("s-heading", v.title),
        meta,
        el("s-text", "Recreated by " + v.stores + (v.stores===1?" store":" stores")),
        use,
      );
      if(plan.pro)body.append(promptPanel(api,"recreate/library/"+v.id+"/prompt",status));else if(plan.available)body.append(action("View prompt · Pro",openPlans,status,true));
      card.append(body); list.append(card);
    });
    if (!rows.length) {list.append(el("p", "No published references yet."));return;}
    if (plan.pro) {if(initialReference){const match=rows.find(v=>v.id===initialReference.id);initialReference=null;if(match)choose(match);else status.textContent="This reference is no longer available.";}return;}
    if (!plan.available) {status.textContent = "Shopify could not verify your plan. Reopen Recreate to retry.";return;}
    const note = el("s-banner", null, "library-plan-note");
    const badge = el("s-badge", "Pro");
    const message=el("div",null,"rc-toolbar");
    message.append(badge, el("s-text", "Recreate a Featured or Community video with CreatorVex Pro."), action("View plans", openPlans, status, true));
    note.append(message);list.before(note);

  }
  for (const [f, t] of [
    ["featured", "Featured Library"],
    ["community", "Community Library"],
    ["upload", "Upload Your Video"],
    ["trending", "Trending"],
    ["most", "Most Recreated"],
    ["newest", "Newest"],
  ]) {
    const b = action(t, () => filter(f), status, true);
    b.dataset.filter = f;
    tabs.append(b);
  }
  filter(initialReference?.kind==="community"?"community":"featured").catch((e) => (status.textContent = e.message));
}
export function publicLibrary(root, api, onSelect, openPlans) {
  const page=el("s-page"), shell=el("div",null,"rc-studio"), tabs=el("div",null,"rc-toolbar"),
    list=el("div",null,"rc-library"), status=el("p"), banner=el("s-banner",null,"library-plan-note");
  page.setAttribute("heading","Public Library");
  status.setAttribute("role","status");
  tabs.setAttribute("role","group");
  tabs.setAttribute("aria-label","Library filters");
  shell.append(el("s-paragraph","Browse published videos and recreate your favorite scene with your own product."),tabs,banner,list,status);
  page.append(shell);root.replaceChildren(page);
  banner.style.display="none";
  const access=api("recreate/access").catch(()=>({pro:false,available:false}));
  let revision=0;
  async function filter(f) {
    const rev=++revision;
    list.replaceChildren(el("s-spinner"));status.textContent="";banner.style.display="none";
    for(const b of tabs.children){
      const selected=b.dataset.filter===f;
      b.setAttribute("aria-pressed",String(selected));b.setAttribute("variant",selected?"primary":"secondary");
    }
    try{
      const [rows,plan]=await Promise.all([api("recreate/library?filter="+f),access]);
      if(rev!==revision||!shell.isConnected)return;
      list.replaceChildren();
      if(!plan.pro){
        banner.replaceChildren(el("s-text",plan.available?"Preview all videos for free. Recreate library videos with CreatorVex Pro.":"Shopify could not verify your plan. Reopen Public Library to retry."));
        if(plan.available)banner.append(action("View plans",openPlans,status,true));
        banner.style.display="";
      }
      renderPaged(rows,list,v=>{
        const card=el("s-section"),body=el("div",null,"rc-card"),meta=el("div",null,"rc-meta"),video=libraryPreview(v);
        meta.append(el("s-badge",v.kind==="featured"?"Featured":"Community"),el("s-badge",v.category),el("s-text",Number(v.seconds).toFixed(1)+"s"));
        const use=action(plan.pro?"Recreate with my product":plan.available?"Unlock with Pro":"Recreate unavailable",()=>plan.pro?onSelect(v):openPlans(),status,true);
        use.disabled=!plan.pro&&!plan.available;
        if(plan.pro)use.setAttribute("variant","primary");
        body.append(video,el("s-heading",v.title),meta,el("s-text","Recreated by "+v.stores+(v.stores===1?" store":" stores")),use);
        if(plan.pro)body.append(promptPanel(api,"recreate/library/"+v.id+"/prompt",status));else if(plan.available)body.append(action("View prompt · Pro",openPlans,status,true));
        card.append(body);list.append(card);
      });
      if(!rows.length)list.append(el("s-paragraph","No published references yet."));
    }catch(e){if(rev===revision&&shell.isConnected){list.replaceChildren();status.textContent=e.message;list.append(action("Retry",()=>filter(f),status,true));}}
  }
  for(const [f,t] of [["newest","All videos"],["featured","Featured"],["community","Community"],["trending","Trending"],["most","Most Recreated"]]){
    const b=action(t,()=>filter(f),status,true);b.dataset.filter=f;tabs.append(b);
  }
  void filter("newest");
}
export function community(card, job, api) {
  const box = el("section", null, "community-actions"),
    status = el("p");
  card.append(box, status);
  async function render() {
    const url = "recreate/community/" + job.id,
      r = await api(url);
    box.replaceChildren();
    if (r.rewarded > 0) {
      const badge = el("s-badge", "+" + r.rewarded + (r.rewarded === 1 ? " credit" : " credits") + " earned from this video");
      badge.setAttribute("tone", "success");
      box.append(badge);
    }
    if (["published", "pending", "disabled"].includes(r.status)) {
      box.append(
        el(
          "strong",
          r.status === "published"
            ? "Published in the Community Library"
            : r.status === "pending"
              ? (r.rewarded ? "Pending Approval" : "Pending Approval · " + r.reward + " credits on approval")
              : "Publication paused",
        ),
        action(
          "Withdraw video",
          async () => {
            await api(url, { action: "withdraw" });
            await render();
          },
          status,
          true,
        ),
      );
      return;
    }
    if (["deleted", "rejected"].includes(r.status)) {
      box.append(el("p", "Submission " + r.status));
      return;
    }
    const join = action(
      r.rewarded ? "Republish video" : "Publish & Earn Credits",
      async () => {
        const title = input(
            "text",
            job.concept_title || job.product_title || "Product video",
          ),
          category = input("text", "Advertising"),
          consent = input("checkbox"), promptConsent=input("checkbox");
        const preview=r.hasPrompt?await api(url+"/prompt"):null;
        if(r.hasPrompt&&!preview?.prompt)throw Error("Original prompt could not be loaded. Try again.");
        const promptText=el("pre",preview?.prompt||"");promptText.style.cssText="white-space:pre-wrap;overflow-wrap:anywhere;max-height:240px;overflow:auto;font:inherit;font-size:13px";
        box.replaceChildren(
          field("Title", title),
          field("Category", category),
          field(
            "I allow other CreatorVex users to view this video and use it as a creative reference.",
            consent,
          ),
          ...(preview?.prompt?[el("strong","Original production prompt"),promptText,field("I allow Pro subscribers to view, copy and adapt this exact prompt. I have reviewed it and removed any sensitive information from my source material.",promptConsent)]:[el("small","No original prompt was recorded for this video.")]),
          action(
            "Submit for approval · " + r.reward + " credits",
            async () => {
              if (!consent.checked)
                throw Error("Explicit consent is required.");
              if(preview?.prompt&&!promptConsent.checked)throw Error("Consent to sharing the original prompt is required.");
              await api(url, {
                title: title.value,
                category: category.value,
                consent: true,
                promptConsent:promptConsent.checked,
              });
              await render();
            },
            status,
            true,
          ),
        );
      },
      status,
      true,
    );
    box.append(
      join,
      ...(r.rewarded ? [] : [el("small", "Earn " + r.reward + " credits after approval.")]),
    );
  }
  render().catch((e) => (status.textContent = e.message));
}
export async function libraryAdmin(root, api) {
  const shell = el("section", null, "recreate-panel"),
    status = el("p"),
    form = el("div", null, "promo-form"),
    list = el("div", null, "recreate-grid");
  root.replaceChildren(shell);
  shell.append(el("h2", "Recreate Library"), form, status, list);
  const title = input("text"),
    category = input("text", "Advertising"),
    direction = el("textarea"),
    file = input("file"),
    source = select([["", "Choose a completed video"]]),
    sourcePreview = el("div"),
    preview = el("div");
  const meta = () => ({
    title: title.value,
    category: category.value,
    direction: direction.value,
  });
  let localUrl;
  file.onchange = () => {
    if (localUrl) URL.revokeObjectURL(localUrl);
    preview.replaceChildren();
    if (file.files[0]) {
      localUrl = URL.createObjectURL(file.files[0]);
      preview.append(player(localUrl));
    }
  };
  const publish = action(
    "Publish to Featured",
    async () => {
      await upload("admin/recreate/upload", file.files[0], meta());
      await libraryAdmin(root, api);
    },
    status,
  );
  form.append(
    field("Title", title),
    field("Category", category),
    field("Hidden production prompt (optional)", direction),
    field("Upload MP4", file),
    preview,
    publish,
    field("Import from My Creations", source),
    sourcePreview,
    action(
      "Publish selected creation",
      async () => {
        await api("admin/recreate/import", { ...meta(), jobId: source.value });
        await libraryAdmin(root, api);
      },
      status,
    ),
  );
  let page = 1;
  const more = action("Load more creations", async () => loadSources(), status);
  form.append(more);
  async function loadSources() {
    const r = await api("admin/inspiration/sources?page=" + page);
    for (const j of r.sources) {
      const o = el(
        "option",
        (j.product_title || "Product") + " · " + (j.concept_title || "Video"),
      );
      o.value = j.id;
      o.dataset.url = j.video_url;
      source.append(o);
    }
    page++;
    more.hidden = !r.hasNext;
  }
  source.onchange = () => {
    sourcePreview.replaceChildren();
    const url = source.selectedOptions[0]?.dataset.url;
    if (url) sourcePreview.append(player(url));
  };
  try {
    const [rows] = await Promise.all([api("admin/recreate"), loadSources()]);
    for (const v of rows) {
      const card = el("article", null, "tile"),
        info = el("p");
      const manage = async (action, extra = {}) => {
        await api("admin/recreate/manage", { id: v.id, action, ...extra });
        await libraryAdmin(root, api);
      };
      card.append(
        player(v.url),
        el("h3", v.title),
        el("small", v.kind + " · " + v.category + " · " + v.status),
        el(
          "p",
          v.stores + " unique stores · " + v.generations + " generations",
        ),
      );
      if (v.status === "pending")
        card.append(
          action(
            "Approve · " + v.reward + " credits",
            () => manage("approve"),
            info,
          ),
          action("Reject", () => manage("reject"), info),
        );
      if (v.status === "published" || v.status === "disabled")
        card.append(
          action(
            v.status === "published" ? "Disable" : "Enable",
            () => manage(v.status === "published" ? "disable" : "enable"),
            info,
          ),
        );
      const position = input("number", v.position);
      card.append(
        field("Display order (lowest first)", position),
        action(
          "Save order",
          () => manage("position", { position: Number(position.value) }),
          info,
        ),
      );
      if (v.kind === "featured")
        card.append(
          action(
            "Edit details",
            () => {
              const t = input("text", v.title),
                c = input("text", v.category),
                d = el("textarea");
              card.append(
                field("Title", t),
                field("Category", c),
                field("Replacement hidden direction (optional)", d),
                action(
                  "Save details",
                  () =>
                    manage("edit", {
                      title: t.value,
                      category: c.value,
                      ...(d.value ? { direction: d.value } : {}),
                    }),
                  info,
                ),
              );
            },
            info,
          ),
        );
      card.append(
        action(
          "Delete",
          () => {
            if (confirm("Delete this reference video?"))
              return manage("delete");
          },
          info,
        ),
        info,
      );
      list.append(card);
    }
  } catch (e) {
    status.textContent = e.message;
  }
}

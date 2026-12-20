import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { supabaseConfig, type OberSession } from "../lib/auth";

type Driver = {
  user_id: string; display_name: string | null; phone_e164: string | null; country_code: string;
  city_id: string | null; legal_name: string | null; application_status: string | null;
  onboarding_status: string; vehicle_id: string | null; make: string | null; model: string | null;
  model_year: number | null; color: string | null; registration_number: string | null; service_code: string | null;
};
type Row = Record<string, any>;
const documentTypes = [
  ["identity_front","Identidad · frente",false],["identity_back","Identidad · reverso",false],
  ["driver_license","Licencia de conducir",false],["vehicle_registration","Tarjeta de circulación",false],
  ["vehicle_insurance","Seguro del vehículo",false],["vehicle_inspection","Inspección vehicular",false],
  ["vehicle_front","Foto frontal del vehículo",true],["vehicle_back","Foto trasera del vehículo",true],
  ["vehicle_side","Foto lateral del vehículo",true],["vehicle_interior","Foto interior del vehículo",true],
  ["driver_profile_photo","Foto de perfil del conductor",true],["driver_cover_photo","Foto de portada del conductor",true],["other","Otro documento",false],
] as const;
const inputStyle: CSSProperties = { width:"100%",boxSizing:"border-box",padding:"9px 10px",borderRadius:8,border:"1px solid #40513b",background:"#0d160d",color:"#f2f7ed",fontSize:12 };
const buttonStyle: CSSProperties = { border:0,borderRadius:8,padding:"9px 12px",background:"#b7f52c",color:"#17210f",fontWeight:800,fontSize:11,cursor:"pointer" };

async function rpc(session: OberSession, name: string, args: Row) {
  const {url,key}=supabaseConfig();
  const response=await fetch(url+"/rest/v1/rpc/"+name,{method:"POST",headers:{apikey:key,Authorization:"Bearer "+session.access_token,"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify(args),cache:"no-store"});
  const body=await response.json().catch(()=>null);
  if(!response.ok) throw new Error(body?.message||body?.details||"No se pudo completar la operación.");
  return body;
}
async function rest(session: OberSession, path: string) {
  const {url,key}=supabaseConfig();
  const response=await fetch(url+"/rest/v1/"+path,{headers:{apikey:key,Authorization:"Bearer "+session.access_token,Accept:"application/json"},cache:"no-store"});
  const body=await response.json().catch(()=>null);
  if(!response.ok) throw new Error(body?.message||"No se pudo cargar el expediente.");
  return body;
}

export function DriverAssistancePanel({session,initiallyExpanded=false}:{session:OberSession;initiallyExpanded?:boolean}) {
  const [expanded,setExpanded]=useState(initiallyExpanded);
  const [query,setQuery]=useState("");
  const [results,setResults]=useState<Driver[]>([]);
  const [driver,setDriver]=useState<Driver|null>(null);
  const [documents,setDocuments]=useState<Row[]>([]);
  const [audit,setAudit]=useState<Row[]>([]);
  const [displayName,setDisplayName]=useState("");
  const [legalName,setLegalName]=useState("");
  const [phone,setPhone]=useState("");
  const [make,setMake]=useState("");
  const [model,setModel]=useState("");
  const [year,setYear]=useState("");
  const [color,setColor]=useState("");
  const [plate,setPlate]=useState("");
  const [vehicleType,setVehicleType]=useState("");
  const [serviceCode,setServiceCode]=useState("");
  const [serviceOptions,setServiceOptions]=useState<{code:string;name:string}[]>([]);
  const [docType,setDocType]=useState("vehicle_registration");
  const [file,setFile]=useState<File|null>(null);
  const [busy,setBusy]=useState("");
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const [preview,setPreview]=useState("");

  const selectedType=useMemo(()=>documentTypes.find(x=>x[0]===docType),[docType]);
  useEffect(()=>{
    let active=true;
    rest(session,"service_types?select=code,name,is_enabled&is_enabled=eq.true&order=sort_order.asc")
      .then(rows=>{if(active)setServiceOptions(Array.isArray(rows)?rows:[]);})
      .catch(e=>{if(active)setError(e instanceof Error?e.message:"No se pudieron cargar las categorías configuradas.");});
    return()=>{active=false;};
  },[session.access_token]);
  useEffect(()=>{
    if(!file||!file.type.startsWith("image/")){setPreview("");return;}
    const url=URL.createObjectURL(file);setPreview(url);return()=>URL.revokeObjectURL(url);
  },[file]);

  useEffect(()=>{
    if(!driver){setDocuments([]);setAudit([]);return;}
    let active=true;
    Promise.all([
      rest(session,"driver_documents?select=id,document_type,status,created_at,vehicle_id,storage_path&driver_user_id=eq."+driver.user_id+"&order=created_at.desc&limit=100"),
      rest(session,"driver_assistance_audit?select=id,actor_role,action,details,created_at&driver_user_id=eq."+driver.user_id+"&order=created_at.desc&limit=30"),
      rest(session,"driver_vehicles?select=id,vehicle_type,service_code&driver_user_id=eq."+driver.user_id+"&order=created_at.desc&limit=1"),
    ]).then(([docs,logs,vehicles])=>{if(active){setDocuments(docs||[]);setAudit(logs||[]);setVehicleType(vehicles?.[0]?.vehicle_type||"");}}).catch(e=>{if(active)setError(e instanceof Error?e.message:"No se pudo cargar el historial.");});
    return()=>{active=false;};
  },[driver?.user_id,session.access_token]);

  async function searchDrivers(){
    if(query.trim().length<2){setError("Escribe al menos dos caracteres para buscar.");return;}
    setBusy("search");setError("");setNotice("");
    try{const rows=await rpc(session,"ober_support_find_drivers",{p_query:query.trim()}) as Driver[];setResults(Array.isArray(rows)?rows:[]);setDriver(null);if(!rows?.length)setNotice("No se encontraron conductores dentro de tu ámbito de soporte.");}
    catch(e){setError(e instanceof Error?e.message:"No se pudo buscar el conductor.");}
    finally{setBusy("");}
  }
  function chooseDriver(row:Driver){
    setDriver(row);setDisplayName(row.display_name||"");setLegalName(row.legal_name||"");setPhone(row.phone_e164||"");
    setMake(row.make||"");setModel(row.model||"");setYear(row.model_year?String(row.model_year):"");setColor(row.color||"");setPlate(row.registration_number||"");setServiceCode(row.service_code||"");
    setFile(null);setNotice("");setError("");
  }
  async function saveDetails(){
    if(!driver||busy)return;
    if(year.trim()&&(!/^\d{4}$/.test(year.trim())||Number(year)<1900||Number(year)>new Date().getFullYear()+1)){setError("El año del vehículo no es válido.");return;}
    setBusy("save");setError("");setNotice("");
    try{
      await rpc(session,"ober_support_update_driver_details",{
        p_driver_user_id:driver.user_id,p_display_name:displayName.trim()||null,p_legal_name:legalName.trim()||null,
        p_phone_e164:phone.trim()||null,p_vehicle_id:driver.vehicle_id||null,
        p_vehicle_make:make.trim()||null,p_vehicle_model:model.trim()||null,
        p_vehicle_year:year.trim()?Number(year):null,p_vehicle_color:color.trim()||null,p_registration_number:plate.trim()||null,
      });
      setNotice("Información guardada. El historial registra la asistencia y el conductor sigue pendiente de validación.");
      await searchSelected();
    }catch(e){setError(e instanceof Error?e.message:"No se pudo guardar la información.");}
    finally{setBusy("");}
  }
  async function saveServiceCategory(){
    if(!driver||busy)return;
    if(!driver.vehicle_id){setError("Este conductor no tiene un vehículo asociado. Completa primero el registro del vehículo para asignarle una categoría.");return;}
    if(!serviceCode){setError("Selecciona la categoría de servicio correcta.");return;}
    if(serviceCode===driver.service_code){setNotice("La categoría seleccionada ya está asignada.");return;}
    setBusy("category");setError("");setNotice("");
    try{
      await rpc(session,"ober_admin_update_driver_vehicle_category",{
        p_driver_user_id:driver.user_id,p_vehicle_id:driver.vehicle_id,p_service_code:serviceCode
      });
      setNotice("Categoría de servicio actualizada correctamente. La nueva categoría queda asociada al vehículo y se reflejará en la clasificación del conductor para los usuarios.");
      await searchSelected();
    }catch(e){setError(e instanceof Error?e.message:"No se pudo actualizar la categoría. Verifica que tengas permisos de administración en ese país y ciudad.");}
    finally{setBusy("");}
  }

  async function searchSelected(){
    if(!driver)return;
    const rows=await rpc(session,"ober_support_find_drivers",{p_query:driver.user_id}) as Driver[];
    const refreshed=Array.isArray(rows)?rows.find(x=>x.user_id===driver.user_id):null;
    if(refreshed){setDriver(refreshed);setDisplayName(refreshed.display_name||"");setLegalName(refreshed.legal_name||"");setPhone(refreshed.phone_e164||"");setMake(refreshed.make||"");setModel(refreshed.model||"");setYear(refreshed.model_year?String(refreshed.model_year):"");setColor(refreshed.color||"");setPlate(refreshed.registration_number||"");setServiceCode(refreshed.service_code||"");}
    const [docs,logs,vehicles]=await Promise.all([
      rest(session,"driver_documents?select=id,document_type,status,created_at,storage_path,vehicle_id&driver_user_id=eq."+driver.user_id+"&order=created_at.desc&limit=100"),
      rest(session,"driver_assistance_audit?select=id,actor_role,action,details,created_at&driver_user_id=eq."+driver.user_id+"&order=created_at.desc&limit=30"),
      rest(session,"driver_vehicles?select=id,vehicle_type,service_code&driver_user_id=eq."+driver.user_id+"&order=created_at.desc&limit=1"),
    ]);
    setDocuments(docs||[]);setAudit(logs||[]);setVehicleType(vehicles?.[0]?.vehicle_type||"");
  }
  async function openDriverDocument(path:string){
    if(!path)return;
    try{
      const {url,key}=supabaseConfig();
      const response=await fetch(`${url}/storage/v1/object/sign/ober-driver-private/${path.split("/").map(encodeURIComponent).join("/")}`,{
        method:"POST",headers:{apikey:key,Authorization:"Bearer "+session.access_token,"Content-Type":"application/json"},
        body:JSON.stringify({expiresIn:600})
      });
      const body=await response.json().catch(()=>({}));
      if(!response.ok||!body.signedURL)throw new Error(body.message||"No se pudo abrir el documento.");
      window.open(body.signedURL.startsWith("http")?body.signedURL:`${url}/storage/v1${body.signedURL}`,"_blank","noopener,noreferrer");
    }catch(e){setError(e instanceof Error?e.message:"No se pudo abrir el documento.");}
  }

  const requiredChecklist=[
    ["identity_front","Cédula / identidad · frente",false],["identity_back","Cédula / identidad · reverso",false],
    ["driver_license","Licencia de conducir",false],["vehicle_registration","Tarjeta de circulación / matrícula",false],
    ["vehicle_insurance","Seguro vigente del vehículo",false],["vehicle_inspection","Inspección técnica vehicular",false],
    ["vehicle_front","Foto principal del vehículo",true],["vehicle_back","Foto trasera del vehículo",true],
    ["vehicle_side","Foto lateral del vehículo",true],["vehicle_interior","Foto interior del vehículo",true],
    ["driver_profile_photo","Foto de perfil del chofer",true],["driver_cover_photo","Foto de portada del perfil",true],
  ] as const;
  const latestDocument=(type:string)=>documents.filter(d=>d["document_type"]===type).sort((a,b)=>String(b["created_at"]).localeCompare(String(a["created_at"])))[0];
  const checklistSummary=requiredChecklist.reduce((acc,item)=>{
    const d=latestDocument(item[0]);
    if(!d)acc.missing++;else if(d["status"]==="pending")acc.pending++;else if(d["status"]==="approved")acc.approved++;else if(d["status"]==="rejected")acc.rejected++;
    return acc;
  },{missing:0,pending:0,approved:0,rejected:0});

  async function uploadDocument(){
    if(!driver||!file||busy)return;
    const imageOnly=Boolean(selectedType?.[2]);
    const allowed=imageOnly?["image/jpeg","image/png","image/webp"]:["image/jpeg","image/png","image/webp","application/pdf"];
    if(!allowed.includes(file.type)){setError(imageOnly?"Esta fotografía debe ser JPG, PNG o WebP.":"El documento debe ser JPG, PNG, WebP o PDF.");return;}
    if(file.size<=0||file.size>12*1024*1024){setError("El archivo debe tener contenido y pesar como máximo 12 MB.");return;}
    if(docType.startsWith("vehicle_")&&!driver.vehicle_id){setError("Este conductor todavía no tiene un vehículo asociado. Completa primero el registro del vehículo.");return;}
    setBusy("upload");setError("");setNotice("");
    const {url,key}=supabaseConfig();
    const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,"-").slice(-90)||"documento";
    const path=driver.user_id+"/"+Date.now()+"-"+crypto.randomUUID()+"-"+safeName;
    try{
      const response=await fetch(url+"/storage/v1/object/ober-driver-private/"+path.split("/").map(encodeURIComponent).join("/"),{
        method:"POST",headers:{apikey:key,Authorization:"Bearer "+session.access_token,"Content-Type":file.type,"x-upsert":"false"},body:file
      });
      const uploadBody=await response.json().catch(()=>null);
      if(!response.ok)throw new Error(uploadBody?.message||uploadBody?.error||"No se pudo subir el archivo privado.");
      await rpc(session,"ober_support_assist_driver_document",{
        p_driver_user_id:driver.user_id,p_vehicle_id:docType.startsWith("vehicle_")?driver.vehicle_id:null,
        p_document_type:docType,p_storage_path:path
      });
      setFile(null);setNotice("Documento cargado correctamente y enviado a revisión. Su estado es PENDIENTE; soporte no puede aprobarlo.");
      await searchSelected();
    }catch(e){setError(e instanceof Error?e.message:"No se pudo guardar el documento. Si se subió el archivo, solicita revisión antes de volver a cargarlo.");}
    finally{setBusy("");}
  }

  return <section style={{margin:"10px",padding:12,border:"1px solid #b7f52c55",borderRadius:12,background:"#101a10",color:"#edf5e7",flexShrink:0,maxHeight:initiallyExpanded?"none":expanded?"45%":undefined,overflow:expanded?"auto":undefined}}>
    <button type="button" onClick={()=>setExpanded(v=>!v)} style={{...buttonStyle,width:"100%",textAlign:"left"}}>{expanded?"Cerrar asistencia de conductores":"＋ Completar expediente de conductor (admin / soporte)"}</button>
    {expanded&&<div style={{display:"grid",gap:9,marginTop:10}}>
      <p style={{fontSize:11,color:"#b8c6ae",margin:0}}>Busca por nombre, teléfono, placa o ID. Solo aparecerán conductores dentro de tu ámbito autorizado. Los documentos cargados quedan pendientes de aprobación.</p>
      <div style={{display:"flex",gap:6}}><input style={{...inputStyle,flex:1}} value={query} onChange={e=>setQuery(e.target.value)} placeholder="Nombre, teléfono, placa o ID"/><button type="button" style={buttonStyle} disabled={!!busy} onClick={()=>void searchDrivers()}>{busy==="search"?"Buscando…":"Buscar"}</button></div>
      {results.length>0&&!driver&&<div style={{display:"grid",gap:5,maxHeight:140,overflow:"auto"}}>{results.map((row)=><button type="button" key={row.user_id} onClick={()=>chooseDriver(row)} style={{textAlign:"left",padding:8,borderRadius:8,border:"1px solid #43513e",background:"#1b2818",color:"#f2f7ed",fontSize:11}}><b>{row.legal_name||row.display_name||"Conductor"}</b><span style={{display:"block",color:"#b7c7ad"}}>{row.phone_e164||"Sin teléfono"} · {row.registration_number||"Sin placa"} · {row.country_code}</span></button>)}</div>}
      {driver&&<>
        <div style={{padding:8,borderRadius:8,background:"#1b2818",fontSize:11}}><b>{driver.legal_name||driver.display_name||"Conductor"}</b><div style={{color:"#b7c7ad"}}>{driver.phone_e164||"Sin teléfono"} · País: {driver.country_code} · Servicio: {driver.service_code||"Sin seleccionar"} · Estado: {driver.onboarding_status}</div><button type="button" onClick={()=>{setDriver(null);setResults([]);}} style={{...buttonStyle,marginTop:6,background:"#344332",color:"#fff"}}>Elegir otro conductor</button></div>
        <div style={{padding:"10px 0 2px",borderBottom:"1px solid #ffffff20"}}><b style={{fontSize:12}}>1. Datos del conductor</b></div>
        <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))",gap:7}}>
          <label style={{fontSize:10}}>Nombre visible<input style={inputStyle} value={displayName} onChange={e=>setDisplayName(e.target.value)}/></label>
          <label style={{fontSize:10}}>Nombre legal<input style={inputStyle} value={legalName} onChange={e=>setLegalName(e.target.value)}/></label>
          <label style={{fontSize:10}}>Teléfono (+505…)<input style={inputStyle} value={phone} onChange={e=>setPhone(e.target.value)}/></label>
        </div>
        <div style={{padding:"10px 0 2px",borderBottom:"1px solid #ffffff20"}}><b style={{fontSize:12}}>2. Datos del vehículo</b></div>
        <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))",gap:7}}>
          <label style={{fontSize:10}}>Tipo de vehículo<input style={inputStyle} value={vehicleType==="car"?"Automóvil":vehicleType==="motorcycle"?"Motocicleta":vehicleType==="van"?"Van":vehicleType||"No indicado"} readOnly/></label>
          <label style={{fontSize:10}}>Categoría de servicio<select style={inputStyle} value={serviceCode} onChange={e=>setServiceCode(e.target.value)} disabled={!driver.vehicle_id||!!busy}><option value="">Selecciona una categoría</option>{serviceOptions.map(option=><option key={option.code} value={option.code}>{option.name.replace(/^OBER(?=\s)/, "Ober")}</option>)}</select></label>
        </div>
        {!driver.vehicle_id&&<p style={{fontSize:10,color:"#fbbf24",margin:"0 0 6px"}}>Este expediente todavía no tiene un vehículo asociado. Registra o vincula el vehículo antes de cambiar su categoría.</p>}
        <button type="button" style={{...buttonStyle,background:"#d7f99a"}} disabled={!!busy||!driver.vehicle_id||!serviceCode||serviceCode===driver.service_code} onClick={()=>{if(window.confirm("¿Cambiar la categoría de servicio de este conductor? La nueva categoría se aplicará al vehículo y a su clasificación en Ober."))void saveServiceCategory();}}>{busy==="category"?"Actualizando categoría…":"Guardar cambio de categoría"}</button>
        <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))",gap:7}}>
          <label style={{fontSize:10}}>Marca del vehículo<input style={inputStyle} value={make} onChange={e=>setMake(e.target.value)}/></label>
          <label style={{fontSize:10}}>Modelo<input style={inputStyle} value={model} onChange={e=>setModel(e.target.value)}/></label>
          <label style={{fontSize:10}}>Año<input style={inputStyle} inputMode="numeric" value={year} onChange={e=>setYear(e.target.value)}/></label>
          <label style={{fontSize:10}}>Color<input style={inputStyle} value={color} onChange={e=>setColor(e.target.value)}/></label>
          <label style={{fontSize:10}}>Placa<input style={inputStyle} value={plate} onChange={e=>setPlate(e.target.value)}/></label>
        </div>
        <div style={{padding:"10px 0 2px",borderBottom:"1px solid #ffffff20"}}><b style={{fontSize:12}}>3. Lista completa de documentos requeridos</b></div>
        <div style={{display:"flex",gap:6,flexWrap:"wrap",fontSize:10}}>
          <span style={{background:"#422006",color:"#fcd34d",padding:"5px 8px",borderRadius:7}}>Faltan: {checklistSummary.missing}</span>
          <span style={{background:"#1e3a8a",color:"#bfdbfe",padding:"5px 8px",borderRadius:7}}>En revisión: {checklistSummary.pending}</span>
          <span style={{background:"#14532d",color:"#bbf7d0",padding:"5px 8px",borderRadius:7}}>Aprobados: {checklistSummary.approved}</span>
          <span style={{background:"#7f1d1d",color:"#fecaca",padding:"5px 8px",borderRadius:7}}>Rechazados: {checklistSummary.rejected}</span>
        </div>
        <div style={{display:"grid",gap:5}}>
          {requiredChecklist.map(([type,label,imageOnly],index)=>{
            const doc=latestDocument(type);
            const state=!doc?"FALTANTE":doc["status"]==="pending"?"RECIBIDO · PENDIENTE DE REVISIÓN":doc["status"]==="approved"?"APROBADO":doc["status"]==="rejected"?"RECHAZADO · REQUIERE CORRECCIÓN":String(doc["status"]||"PENDIENTE").toUpperCase();
            const color=!doc?"#fbbf24":doc["status"]==="approved"?"#86efac":doc["status"]==="rejected"?"#fca5a5":doc["status"]==="pending"?"#93c5fd":"#d1d5db";
            return <div key={type} style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,padding:"8px 9px",borderRadius:8,border:"1px solid "+(!doc?"#a162074d":doc["status"]==="approved"?"#16a34a66":doc["status"]==="rejected"?"#dc262666":"#3b82f666"),background:!doc?"#42200633":doc["status"]==="approved"?"#14532d33":doc["status"]==="rejected"?"#7f1d1d33":"#1e3a8a33"}}>
              <div style={{minWidth:0}}><b style={{fontSize:10}}>{index+1}. {label}</b><small style={{display:"block",fontSize:9,color}}>{state}{imageOnly?" · Fotografía":""}{doc?.["created_at"]?" · "+new Date(doc["created_at"]).toLocaleDateString("es-NI"):""}</small></div>
              {doc?.["storage_path"]&&<button type="button" style={{...buttonStyle,padding:"6px 8px",flexShrink:0}} onClick={()=>void openDriverDocument(doc["storage_path"])}>Ver archivo</button>}
            </div>;
          })}
        </div>
        <button type="button" style={buttonStyle} disabled={!!busy} onClick={()=>{if(window.confirm("¿Guardar los datos proporcionados por el conductor? La cuenta no será aprobada."))void saveDetails();}}>{busy==="save"?"Guardando…":"Guardar información asistida"}</button>
        <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(170px,1fr))",gap:7}}>
          <label style={{fontSize:10}}>Documento que se va a cargar<select style={inputStyle} value={docType} onChange={e=>{setDocType(e.target.value);setFile(null);}}>{documentTypes.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          <label style={{fontSize:10}}>Imagen o PDF<input style={inputStyle} type="file" accept={selectedType?.[2]?"image/jpeg,image/png,image/webp":"image/jpeg,image/png,image/webp,application/pdf"} onChange={e=>setFile(e.target.files?.[0]||null)}/></label>
        </div>
        {file&&<div style={{fontSize:10,color:"#d4e5c8"}}>{file.name} · {(file.size/1024/1024).toFixed(2)} MB {preview&&<img src={preview} alt="Vista previa del documento" style={{display:"block",maxWidth:180,maxHeight:110,objectFit:"contain",marginTop:6,borderRadius:6}}/>}</div>}
        <button type="button" style={buttonStyle} disabled={!file||!!busy} onClick={()=>{if(window.confirm("¿Cargar este documento al expediente de este conductor? Quedará pendiente de revisión."))void uploadDocument();}}>{busy==="upload"?"Cargando…":"Cargar documento en nombre del conductor"}</button>
        <div style={{fontSize:10,color:"#b7c7ad"}}><b>Historial de documentos enviados</b><p>La lista anterior muestra todos los requisitos, incluidos los que aún no se han enviado.</p></div>
        <div style={{fontSize:10,color:"#b7c7ad"}}><b>Historial de asistencia</b>{audit.length?audit.slice(0,8).map(a=><div key={a["id"]} style={{padding:"4px 0",borderBottom:"1px solid #ffffff18"}}>{a["action"]==="document_uploaded"?"Documento cargado":"Información actualizada"} · {a["actor_role"]==="support_agent"?"Soporte":"Administración"} · {new Date(a["created_at"]).toLocaleString("es-NI")}</div>):<p>Sin acciones de asistencia.</p>}</div>
      </>}
      {notice&&<p role="status" style={{fontSize:11,color:"#b7f52c",margin:0}}>{notice}</p>}
      {error&&<p role="alert" style={{fontSize:11,color:"#fda4af",margin:0}}>{error}</p>}
    </div>}
  </section>;
}

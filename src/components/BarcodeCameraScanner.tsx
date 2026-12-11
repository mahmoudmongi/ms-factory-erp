import { useEffect, useRef, useState } from "react";
import { Camera, X } from "lucide-react";
import type { Language } from "../i18n";

export default function BarcodeCameraScanner({language,onDetected,onClose}:{language:Language;onDetected:(code:string)=>void;onClose:()=>void}){
 const ar=language==="ar";
 const videoRef=useRef<HTMLVideoElement|null>(null);
 const onDetectedRef=useRef(onDetected);
 onDetectedRef.current=onDetected;
 const streamRef=useRef<MediaStream|null>(null);
 const frameRef=useRef<number>(0);
 const [message,setMessage]=useState(ar?"جارٍ تشغيل الكاميرا…":"Starting camera…");
 useEffect(()=>{
  let alive=true;
  const stop=()=>{if(frameRef.current)cancelAnimationFrame(frameRef.current);streamRef.current?.getTracks().forEach(track=>track.stop());streamRef.current=null;};
  void (async()=>{
   try{
    if(!navigator.mediaDevices?.getUserMedia)throw new Error("camera-unavailable");
    const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
    if(!alive){stream.getTracks().forEach(track=>track.stop());return;}
    streamRef.current=stream;
    if(videoRef.current){videoRef.current.srcObject=stream;await videoRef.current.play();}
    const Detector=(window as any).BarcodeDetector;
    if(!Detector){setMessage(ar?"المتصفح لا يدعم قراءة الباركود مباشرة. استخدم قارئ باركود أو أدخل الكود يدوياً.":"This browser does not support native barcode detection. Use a barcode reader or enter the code manually.");return;}
    const detector=new Detector({formats:["ean_13","ean_8","upc_a","upc_e","code_128","code_39","itf","qr_code"]});
    setMessage(ar?"وجّه الكاميرا إلى الباركود داخل الإطار":"Point the camera at the barcode inside the frame");
    const scan=async()=>{
     if(!alive||!videoRef.current||videoRef.current.readyState<2)return;
     try{const results=await detector.detect(videoRef.current);const value=results?.[0]?.rawValue;if(value){onDetectedRef.current(String(value));stop();return;}}catch{/* Keep scanning; transient camera frames can fail. */}
     if(alive)frameRef.current=requestAnimationFrame(()=>void scan());
    };
    frameRef.current=requestAnimationFrame(()=>void scan());
   }catch(e){
    const reason=e instanceof Error?e.name:"";
    setMessage(ar?(reason==="NotAllowedError"?"تم رفض إذن الكاميرا. اسمح للمتصفح باستخدام الكاميرا ثم حاول مرة أخرى.":"تعذر تشغيل الكاميرا. تحقق من إذن الكاميرا واتصال HTTPS."):(reason==="NotAllowedError"?"Camera permission was denied. Allow camera access and try again.":"Could not start the camera. Check camera permission and HTTPS."));
   }
  })();
  return ()=>{alive=false;stop();};
 },[ar]);
 return <div className="modal-backdrop barcode-camera-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}>
  <div className="catalog-modal barcode-camera-modal" role="dialog" aria-modal="true" aria-label={ar?"مسح الباركود بالكاميرا":"Scan barcode with camera"}>
   <div className="document-detail-heading"><h2><Camera size={18} style={{verticalAlign:"middle",marginInlineEnd:8}}/>{ar?"مسح الباركود بالكاميرا":"Scan barcode with camera"}</h2><button type="button" className="catalog-button icon-only-action" onClick={onClose} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>
   <video ref={videoRef} className="barcode-camera-video" playsInline muted/>
   <p className="barcode-camera-message" role="status">{message}</p>
  </div>
 </div>;
}

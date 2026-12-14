import {content} from './content';import {Logo} from './App';
// Every part of this screen is editable from Admin > Website control center > Intro & owner.
export default function Intro({onStart}:{onStart:()=>void}){
 const img=content('intro.image').trim(),safe=/^https:\/\/[^\s"')]+$/.test(img),full=safe&&content('intro.layout')==='image';
 return <div className="login intro" data-custom="">
  {full?<><img className="intro-full" src={img} alt={content('intro.title')}/><button className="btn gold" onClick={onStart}>{content('intro.button')}</button></>
  :<div className="card" style={{textAlign:'center'}}><Logo/>{safe&&<img className="intro-pic" src={img} alt=""/>}
   <h1>{content('intro.title')}</h1><p>{content('intro.subtitle')}</p><p style={{whiteSpace:'pre-wrap'}}>{content('intro.body')}</p>
   <button className="btn gold" style={{width:'100%'}} onClick={onStart}>{content('intro.button')}</button></div>}
 </div>}

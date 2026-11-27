"use client";
import {useCallback,useEffect,useId,useState,type ReactNode,type SetStateAction} from "react";
import {CardToggle} from "./card-toggle";
import {readCardExpansion,writeCardExpansion} from "@/lib/card-expansion";

export function useCardExpanded(cardId:string,defaultExpanded=true){
 const [state,setState]=useState({cardId,expanded:defaultExpanded,restored:false});
 useEffect(()=>{
  let expanded=defaultExpanded;
  try{expanded=readCardExpansion(window.localStorage,cardId,defaultExpanded);}catch{}
  setState({cardId,expanded,restored:true});
 },[cardId,defaultExpanded]);
 useEffect(()=>{
  if(!state.restored||state.cardId!==cardId)return;
  try{writeCardExpansion(window.localStorage,cardId,state.expanded);}catch{}
 },[cardId,state]);
 const setExpanded=useCallback((value:SetStateAction<boolean>)=>{
  setState(old=>({...old,expanded:typeof value==="function"?value(old.expanded):value}));
 },[]);
 return [state.cardId===cardId?state.expanded:defaultExpanded,setExpanded] as const;
}

export function CollapsibleCard({cardId,title,language,summary,defaultExpanded=true,className="",children}:{
 cardId:string;title:string;language:"zh"|"en";summary?:ReactNode;defaultExpanded?:boolean;className?:string;children:ReactNode;
}){
 const [expanded,setExpanded]=useCardExpanded(cardId,defaultExpanded);
 const id=useId(),contentId=id+"-content",titleId=id+"-title";
 return <section className={"ui-surface ui-collapsible-card "+className} aria-labelledby={titleId} data-expanded={expanded}>
  <header className="ui-card-header">
   <h2 id={titleId} className="ui-section-title min-w-0">{title}</h2>
   {!expanded&&summary!=null&&<div className="ui-card-summary ui-number">{summary}</div>}
   <CardToggle expanded={expanded} onToggle={()=>setExpanded(v=>!v)} controls={contentId} label={title} language={language}/>
  </header>
  <div id={contentId} className="ui-collapse-body min-w-0" hidden={!expanded}>{children}</div>
 </section>;
}

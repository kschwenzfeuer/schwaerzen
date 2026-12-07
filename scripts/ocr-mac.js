ObjC.import('Foundation');
// JXA returns NSUInteger values (count, length, NSRange.location/length) as strings -> always coerce with n().
function n(v){return Number(v)}
function rect(r){const x=n(r.origin.x),y=n(r.origin.y),w=n(r.size.width),h=n(r.size.height);return[x,1-y-h,w,h]}
// Vision ignores alpha: transparent PNGs (e.g. rendered PDF pages) become black-on-black. Flatten onto white first.
function handler(path){ObjC.import('Vision');ObjC.import('AppKit');
 const data=$.NSData.dataWithContentsOfFile(path);if(data.isNil())throw new Error('Bild nicht lesbar');
 const rep=$.NSBitmapImageRep.imageRepWithData(data);
 if(rep.isNil()||!rep.hasAlpha)return $.VNImageRequestHandler.alloc.initWithDataOptions(data,$.NSDictionary.dictionary);
 const w=n(rep.pixelsWide),h=n(rep.pixelsHigh),r={origin:{x:0,y:0},size:{width:w,height:h}},z={origin:{x:0,y:0},size:{width:0,height:0}};
 const flat=$.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null,w,h,8,4,true,false,$.NSDeviceRGBColorSpace,0,0);
 $.NSGraphicsContext.saveGraphicsState;$.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(flat));
 $.NSColor.whiteColor.setFill;$.NSBezierPath.fillRect(r);
 rep.drawInRectFromRectOperationFractionRespectFlippedHints(r,z,2/*SourceOver*/,1,false,$());
 $.NSGraphicsContext.restoreGraphicsState;
 return $.VNImageRequestHandler.alloc.initWithDataOptions(flat.representationUsingTypeProperties(4/*PNG*/,$.NSDictionary.dictionary),$.NSDictionary.dictionary)}
function ocr(path){const h=handler(path);const q=$.VNRecognizeTextRequest.alloc.init;q.recognitionLevel=0;q.usesLanguageCorrection=true;try{q.recognitionLanguages=$(['de-DE','en-US'])}catch(e){}
 if(!h.performRequestsError($([q]),null))throw new Error('Vision-Fehler');const res=q.results,lines=[],nr=res.isNil()?0:n(res.count);
 for(let i=0;i<nr;i++){const o=res.objectAtIndex(i),cs=o.topCandidates(1);if(n(cs.count)<1)continue;const c=cs.objectAtIndex(0),t=ObjC.unwrap(c.string),w=[];const re=/\S+/g;let m;
  while((m=re.exec(t))){try{const b=c.boundingBoxForRangeError({location:m.index,length:m[0].length},null);if(b&&!b.isNil())w.push([m.index,m.index+m[0].length].concat(rect(b.boundingBox)))}catch(e){}}
  lines.push({t:t,w:w,b:rect(o.boundingBox)})}
 return{lines:lines}}
// No Ref() out-param for tokenRanges (segfaults in JXA bridge) -> enumerate with a block instead.
function ner(path){ObjC.import('NaturalLanguage');const s=$.NSString.stringWithContentsOfFileEncodingError(path,$.NSUTF8StringEncoding,null);if(s.isNil())throw new Error('Text nicht lesbar');
 const tg=$.NLTagger.alloc.initWithTagSchemes($([$.NLTagSchemeNameType]));tg.string=s;const r={location:0,length:n(s.length)};try{tg.setLanguageRange($.NLLanguageGerman,r)}catch(e){}
 const out=[];// 22 = OmitPunctuation|OmitWhitespace|JoinNames
 tg.enumerateTagsInRangeUnitSchemeOptionsUsingBlock(r,$.NLTokenUnitWord,$.NLTagSchemeNameType,22,function(tag,range,stop){
  if(!tag||tag.isNil())return;const t=ObjC.unwrap(tag);if(t!=='PersonalName'&&t!=='OrganizationName'&&t!=='PlaceName')return;const a=n(range.location);out.push([a,a+n(range.length),t])});
 return{ents:out}}
function run(a){try{return JSON.stringify(a[0]==='ocr'?ocr(a[1]):a[0]==='ner'?ner(a[1]):{error:'?'})}catch(e){return JSON.stringify({error:String(e&&e.message||e)})}}

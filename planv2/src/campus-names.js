// ZHHF Plan v2 presentation names. Keeps exports compatible with viewer.js.
export function campusName(text){
 return String(text ?? '');
}
export const girlsSouth='',girlsNorth='';
export const girlsWing=()=>'';
export function mapLabels(labels){
 return (labels||[]).map(l=>({...l,name:campusName(l.name)}));
}

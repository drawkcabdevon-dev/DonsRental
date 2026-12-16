// Current published terms (see TermsAndConditions): drivers 21+, licence
// held at least one year, pay at pick-up. The unconfirmed deposit/excess/
// First Pay policy from the original #39-#43 commit is deliberately not
// encoded here so the UI never charges or promises it.
export const BOOKING_TERMS = {
  minimumDriverAge: 21,
  minimumLicenceYears: 1,
};

export function parseISODate(value?: string): Date | null {
  if (!value) return null;
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d : null;
}
export function toISODate(d: Date): string {
  const p = (n:number)=>String(n).padStart(2,'0');
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`;
}
export function formatBarbadosDate(value?: string): string {
  const d = parseISODate(value);
  return d ? d.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}) : 'Not selected';
}
export function formatTime12(value?: string): string {
  if (!value) return 'Not selected';
  const [h,m]=value.split(':').map(Number);
  if (Number.isNaN(h)||Number.isNaN(m)) return value;
  return new Date(2000,0,1,h,m).toLocaleTimeString('en-GB',{hour:'numeric',minute:'2-digit',hour12:true}).toUpperCase();
}
export function parseTypedDate(value:string): string | null {
  const m=value.trim().match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if(!m) return null;
  const d=new Date(Number(m[3]),Number(m[2])-1,Number(m[1]));
  return d.getDate()===Number(m[1])&&d.getMonth()===Number(m[2])-1?toISODate(d):null;
}
export function typedDateValue(value?:string):string{
  const d=parseISODate(value); if(!d)return '';
  const p=(n:number)=>String(n).padStart(2,'0'); return `${p(d.getDate())}/${p(d.getMonth()+1)}/${d.getFullYear()}`;
}
export const money=(n:number)=>`Bds$${n.toLocaleString('en-GB',{minimumFractionDigits:Number.isInteger(n)?0:2,maximumFractionDigits:2})}`;
export function ageOn(dob:string|undefined,on=new Date()):number|null{
  const d=parseISODate(dob); if(!d)return null;
  let age=on.getFullYear()-d.getFullYear();
  if(on<new Date(on.getFullYear(),d.getMonth(),d.getDate()))age--;
  return age;
}
export function validPhone(value?:string):boolean{
  const digits=(value||'').replace(/\D/g,'');
  if(digits.length<7||digits.length>15)return false;
  if(/^0+$/.test(digits)||digits==='2460000000'||digits==='0000000')return false;
  return true;
}
export function validLicenceNumber(value?:string):boolean{
  const v=(value||'').trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9 -]{3,19}$/.test(v)&&!['TEST0000','TEST','0000','123456'].includes(v.replace(/[^A-Z0-9]/g,''));
}

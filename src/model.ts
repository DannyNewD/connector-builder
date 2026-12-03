export type Event = {
  container: string; eventType: 'SHIPMENT'|'TRANSPORT'|'EQUIPMENT';
  eventCode: string; eventTime: string; timeZone: string|null;
  classifier: 'ACT'|'EST'|'PLN'|'UNKNOWN'; location: string;
  vessel?:string; voyage?:string; portRole?:'POL'|'POD'|'TS';
  locationName?:string; countryName?:string; locationCode?:string; facilityName?:string;
  description?:string;
};
export type Sample = {url:string; fetchedAt:string; contentType:string; body:string; capture?:string};
export type TestCase = {name:string; raw:string; expected:Event[]};
export type Generated = {code:string; diagnosis:string; tests:TestCase[]};
export const schema = `Return an array of {container,eventType,eventCode,eventTime,timeZone,classifier,location}.
eventType: SHIPMENT|TRANSPORT|EQUIPMENT. eventCode: GTIN,GTOT,LOAD,DISC,ARRI,DEPA,CONF,OTHER.
classifier: ACT|EST|PLN|UNKNOWN. Use explicit source classifier; completed movement wording may imply ACT.
eventTime: ISO local YYYY-MM-DDTHH:mm:ss when timezone unspecified, timeZone:null. NEVER invent UTC.
location: source place/facility text stripped of HTML; retain punctuation. UNKNOWN only if no place or facility is given. Do not invent shipment IDs.
Optional locationName, countryName, locationCode, facilityName: exact source strings stripped of HTML, omit missing values. ONE: copy location.locationName, location.countryName, location.code, yard.yardName respectively. Preserve ALL available parts; do not choose yard instead of city/country. Set location to [locationName,countryName,facilityName] with empty values removed, joined by ' · '; if none exist use locationCode or UNKNOWN. Do not infer city/country from a yard name or decode a location code into an invented country.
Optional description: exact source event/inspection description stripped of markup and trimmed, preserve its language; UI/chat translate it. ThPA: copy the Description cell on EVERY dated row, including DISCHARGE, SAMPLING, CUSTOMS SAMPLING, WEIGHING, AGRICULTURAL(TOTAL) and unfamiliar labels. Inspection rows remain OTHER/UNKNOWN: the description does not prove completion. Do not include INVOICE ISSUED footer as an event.
Optional vessel, voyage (strings), portRole (POL|POD|TS): extract when explicitly present, omit otherwise. Never propagate a vessel across events or infer current onboard status from historical loading.
Yang Ming: tsMode may contain VESSEL<BR />ONE MANCHESTER<BR />(047E): extract vessel ONE MANCHESTER and voyage 047E; standalone VESSEL/TRUCK are modes, not names. Also handle explicit vesselVoyage. Strip markup.
ONE: use vessel or edhVessel name and voyNo+dirCode (preserve leading zeros). Extract portRole POL/POD when eventName explicitly says Port of Loading / Port of Discharge / Port of Discharging or POL/POD, and TS for Transshipment Port or T/S Port. Do not infer port roles from generic locations. Include a small synthetic test with a city/country and no yard, and an explicit Transshipment Port event.
Prefer dcsaStatusInfo when present; don't duplicate conventional and DCSA timelines.
Classify the action, not words in the location: Vessel Departure from Port of Loading is TRANSPORT/DEPA, Vessel Arrival at Port of Discharge is TRANSPORT/ARRI. Check arrival/departure before load/discharge; a port name does not describe an equipment movement. Unloaded from Vessel is EQUIPMENT/DISC, Loaded on Vessel is EQUIPMENT/LOAD.
Sort by eventTime ascending. Empty containers must return [] or throw. Unknown formats must throw.
Skip undated rows without inventing timestamps, while retaining dated rows in the same response. ThPA can include WEIGHING with an empty Date cell alongside dated DISCHARGE and SAMPLING rows; this is not a malformed tracking response. For ThPA, the synthetic test must include an undated row and verify it is skipped.
Context contains container. Do not hardcode event payloads in the parser.`;

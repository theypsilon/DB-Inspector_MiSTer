/** A db_id that can break after its _ and / separators, as a long one must on a narrow screen. @param {string} id */
export function breakableId(id) {
  return id.split(/(?<=[_/])/).flatMap((part, index) => (index ? [<wbr key={index} />, part] : [part]));
}

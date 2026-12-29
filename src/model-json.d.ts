// The trained model is large; declare its type instead of letting TypeScript infer it.
declare module "*/model.json" {
  const data: import("./engine/model.ts").ModelData;
  export default data;
}

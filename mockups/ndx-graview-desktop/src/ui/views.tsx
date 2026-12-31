import { registerDefaultViews } from "@graview/primitives";
import { createViews } from "@graview/react";
import { schema } from "../domain/schema.js";
import { ProductMapView } from "./product-map.js";

/** Graview's own views for every kind, and the product map, which is ours. */
export function views() {
  return registerDefaultViews(schema, createViews(schema))
    .register("part", { cardinality: "many", fidelity: "full" }, ProductMapView as never, { title: "Product map" })
    .register("part", { cardinality: "many", fidelity: "summary" }, ProductMapView as never, { title: "Product map" });
}

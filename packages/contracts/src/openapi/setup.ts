import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

// Zod 4 installs instance methods while schemas are constructed. Run this
// before importing the contract schemas so every registered schema carries the
// OpenAPI extension without loading the generator in application bundles.
extendZodWithOpenApi(z);

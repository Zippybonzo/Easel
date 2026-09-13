"use client";

import type { PropertyDTO } from "@/database/types";
import { createContext, useContext } from "react";

type FormSchemaContextValue = {
  properties: PropertyDTO[];
  questions: { id: string; label: string }[];
};

const FormSchemaContext = createContext<FormSchemaContextValue>({ properties: [], questions: [] });

export const useFormSchema = () => useContext(FormSchemaContext);
export const FormSchemaProvider = FormSchemaContext.Provider;

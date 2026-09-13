"use client";

import type { PropertyDTO } from "@/database/types";
import { createContext, useContext } from "react";

export type FormQuestionRef = {
  id: string;
  label: string;
  propertyId: string;
  sectionIndex: number;
};
export type FormSectionRef = { id: string; title: string; index: number };

type FormSchemaContextValue = {
  properties: PropertyDTO[];
  questions: FormQuestionRef[];
  sections: FormSectionRef[];
};

const FormSchemaContext = createContext<FormSchemaContextValue>({
  properties: [],
  questions: [],
  sections: [],
});

export const useFormSchema = () => useContext(FormSchemaContext);
export const FormSchemaProvider = FormSchemaContext.Provider;

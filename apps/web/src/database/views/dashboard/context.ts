"use client";

import { createContext, useContext } from "react";
import type { DatabaseStore } from "../../store";
import type { DashboardOptions, DashboardWidget, DataSourceDTO, DatabaseDTO } from "../../types";
import type { DropTarget, WidgetPreset } from "./config";

export type DashboardApi = {
  store: DatabaseStore;
  container: DatabaseDTO;
  readOnly: boolean;
  config: DashboardOptions;
  sources: DataSourceDTO[];
  defaultSourceId: string;
  update: (change: (dashboard: DashboardOptions) => DashboardOptions) => void;
  updateWidget: (id: string, change: (widget: DashboardWidget) => DashboardWidget) => void;
  addWidget: (preset: WidgetPreset, target: DropTarget, sourceId?: string) => void;
  duplicate: (id: string) => void;
  remove: (id: string) => void;
  editing: string | null;
  setEditing: (id: string | null) => void;
  expand: (id: string) => void;
  touch: (sourceId: string) => void;
};

export const DashboardContext = createContext<DashboardApi | null>(null);

export const useDashboard = () => {
  const api = useContext(DashboardContext);
  if (!api) throw new Error("useDashboard must be used inside a dashboard");
  return api;
};

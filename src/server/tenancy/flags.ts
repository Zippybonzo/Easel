import { env } from "../cf";

export const tenancyEnabled = (): boolean => env().MULTI_TENANCY === "on";

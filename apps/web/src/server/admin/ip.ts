import { clientIp } from "../api/handler";
import { hashIp } from "../tenancy/platform";

export const requestIpHash = async (): Promise<string | null> => hashIp(await clientIp());

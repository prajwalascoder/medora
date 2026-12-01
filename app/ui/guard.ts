import { cookies } from "next/headers";
import { redirect, notFound } from "next/navigation";
import { current, cookie, identity } from "../../backend/auth";
import { ApiError } from "../../backend/http";
import { railwayBackendOrigin } from "../../shared/railway";

export async function viewer() {
  const token = (await cookies()).get(cookie)?.value;
  if (!token) return null;
  const backend = railwayBackendOrigin();
  if (backend) {
    const response = await fetch(backend + "/api/auth/session", {
      headers: { Cookie: cookie + "=" + encodeURIComponent(token) },
      cache: "no-store",
      redirect: "error",
    });
    if (response.status === 401) return null;
    if (!response.ok)
      throw new Error("The backend could not check this session.");
    const user = (await response.json()) as ReturnType<typeof identity>;
    if (!user?.id || !["student", "admin"].includes(user.role))
      throw new Error("The backend returned an invalid session.");
    return user;
  }
  try {
    return identity((await current(token)).user);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null;
    throw e;
  }
}
export async function requireViewer(role?: "student" | "admin") {
  const user = await viewer();
  if (!user) redirect("/?expired=1");
  if (role && user.role !== role) notFound();
  return user;
}

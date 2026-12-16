"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export type TaskResult = { ok: true } | { ok: false; error: string };

/**
 * Resolve the signed-in person to their employee record. Staff writes are
 * done with the service role (which bypasses RLS), so ownership has to be
 * proven here — a staff member may only ever act as themselves.
 */
async function currentEmployee() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: me } = await supabase
    .from("app_users")
    .select("org_id, role, employee_id")
    .eq("id", user.id)
    .single();

  if (!me?.employee_id) return null;
  return { orgId: me.org_id as string, employeeId: me.employee_id as string };
}

const TASK_PHOTO_BUCKET = "task-photos";

/** Mark a one-off task done, with a required photo of the finished work. */
export async function completeTask(taskId: string, formData: FormData): Promise<TaskResult> {
  const me = await currentEmployee();
  if (!me) return { ok: false, error: "You are not signed in as a team member." };

  const admin = createAdminClient();

  const { data: task } = await admin
    .from("tasks")
    .select("id, org_id, assigned_employee_id")
    .eq("id", taskId)
    .maybeSingle();

  if (!task || task.org_id !== me.orgId) {
    return { ok: false, error: "That task doesn't exist." };
  }
  // Unassigned tasks are open to anyone at the branch; assigned ones are not.
  if (task.assigned_employee_id && task.assigned_employee_id !== me.employeeId) {
    return { ok: false, error: "That task is assigned to someone else." };
  }

  const photo = formData.get("photo");
  if (!(photo instanceof File) || photo.size === 0) {
    return { ok: false, error: "Please attach a photo of the finished task." };
  }
  if (!photo.type.startsWith("image/")) {
    return { ok: false, error: "Only photos are supported." };
  }
  if (photo.size > 10 * 1024 * 1024) {
    return { ok: false, error: "That photo is too big (10MB max)." };
  }

  const note = String(formData.get("note") || "").trim().slice(0, 300) || null;

  const extMatch = photo.name.match(/\.[a-zA-Z0-9]+$/);
  const ext = (extMatch?.[0] || ".jpg").toLowerCase();
  const storagePath = `${me.orgId}/${me.employeeId}/${crypto.randomUUID()}${ext}`;

  const { error: uploadError } = await admin.storage
    .from(TASK_PHOTO_BUCKET)
    .upload(storagePath, photo, { contentType: photo.type || "image/jpeg" });

  if (uploadError) return { ok: false, error: uploadError.message };

  const { error } = await admin
    .from("tasks")
    .update({
      completed_at: new Date().toISOString(),
      completed_by: me.employeeId,
      completion_photo_path: storagePath,
      completion_note: note,
    })
    .eq("id", taskId);

  if (error) {
    await admin.storage.from(TASK_PHOTO_BUCKET).remove([storagePath]);
    return { ok: false, error: error.message };
  }

  revalidatePath("/clock");
  revalidatePath("/tasks");
  return { ok: true };
}

/** Reopen a task — clears the old photo/note, since a redo needs fresh proof. */
export async function reopenTask(taskId: string): Promise<TaskResult> {
  const me = await currentEmployee();
  if (!me) return { ok: false, error: "You are not signed in as a team member." };

  const admin = createAdminClient();

  const { data: task } = await admin
    .from("tasks")
    .select("id, org_id, assigned_employee_id, completion_photo_path")
    .eq("id", taskId)
    .maybeSingle();

  if (!task || task.org_id !== me.orgId) {
    return { ok: false, error: "That task doesn't exist." };
  }
  if (task.assigned_employee_id && task.assigned_employee_id !== me.employeeId) {
    return { ok: false, error: "That task is assigned to someone else." };
  }

  const { error } = await admin
    .from("tasks")
    .update({ completed_at: null, completed_by: null, completion_photo_path: null, completion_note: null })
    .eq("id", taskId);

  if (error) return { ok: false, error: error.message };

  if (task.completion_photo_path) {
    await admin.storage.from(TASK_PHOTO_BUCKET).remove([task.completion_photo_path as string]);
  }

  revalidatePath("/clock");
  revalidatePath("/tasks");
  return { ok: true };
}

/** Let the assignee move their own project along the board. */
export async function updateMyProjectStatus(
  projectId: string,
  status: "todo" | "inprogress" | "review" | "done"
): Promise<TaskResult> {
  const me = await currentEmployee();
  if (!me) return { ok: false, error: "You are not signed in as a team member." };

  const valid = ["todo", "inprogress", "review", "done"];
  if (!valid.includes(status)) return { ok: false, error: "Unknown status." };

  const admin = createAdminClient();

  const { data: project } = await admin
    .from("projects")
    .select("id, org_id, assigned_employee_id:assignee_employee_id")
    .eq("id", projectId)
    .maybeSingle();

  if (!project || project.org_id !== me.orgId) {
    return { ok: false, error: "That project doesn't exist." };
  }
  if (project.assigned_employee_id !== me.employeeId) {
    return { ok: false, error: "That project is assigned to someone else." };
  }

  const { error } = await admin.from("projects").update({ status }).eq("id", projectId);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/clock");
  revalidatePath("/projects");
  return { ok: true };
}

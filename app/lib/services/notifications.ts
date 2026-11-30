import { prisma } from '@/lib/db/prisma';
import { NotificationType, NotificationPriority } from '@prisma/client';
import { dispatchNotification, DispatchOptions } from './notification-dispatcher';
import { suppressedForTriage } from './notification-triage-guard';
import { BOT_USER_IDS } from '@/lib/oracle/projects/gate-constants';
import { homeFeaturesOn } from '@/lib/home/view';

interface CreateNotificationParams {
  userId: string;
  type: NotificationType;
  title: string;
  message?: string;
  entityType?: string;
  entityId?: string;
  bundleKey?: string;
  priority?: NotificationPriority;
  metadata?: Record<string, unknown>;
  /** Who caused this notification (the commenter). Used to quiet bot mentions for the home screen user. */
  actorUserId?: string;
}

/**
 * Create a notification and dispatch to enabled channels (in-app, email, Slack).
 * Uses the multi-channel dispatcher based on user preferences.
 */
export async function createNotification(params: CreateNotificationParams) {
  const {
    userId,
    type,
    title,
    message,
    entityType,
    entityId,
    bundleKey,
    priority,
    metadata,
    actorUserId,
  } = params;

  // A user on the home screen does not get notices when a bot mentions them. Bast's stopped tasks
  // are listed on the home screen instead (tag needs-mike). All channels: nothing is created or sent.
  if (type === 'task_mentioned' && actorUserId && BOT_USER_IDS.includes(actorUserId)) {
    const pref = await prisma.userPreference.findUnique({
      where: { user_id: userId },
      select: { home_view: true },
    });
    if (homeFeaturesOn(pref?.home_view)) return null;
  }

  // A triage task is parked for Mike; a contractor hears nothing about it (also enforced under the dispatcher).
  if (await suppressedForTriage(userId, entityType, entityId)) return null;

  // Use the dispatcher for multi-channel routing
  const result = await dispatchNotification({
    userId,
    type,
    title,
    message,
    entityType,
    entityId,
    bundleKey,
    priority,
    metadata,
  });

  // Return the in-app notification if created
  if (result.inApp.notificationId) {
    return prisma.notification.findUnique({
      where: { id: result.inApp.notificationId },
    });
  }

  return null;
}

/**
 * Legacy function for in-app only notifications (bypasses multi-channel).
 * Use createNotification() for normal use.
 */
export async function createInAppNotificationOnly(params: CreateNotificationParams) {
  const { userId, type, title, message, entityType, entityId, bundleKey, priority } = params;
  if (await suppressedForTriage(userId, entityType, entityId)) return null;

  // If bundling, check for existing recent notification with same bundle key
  if (bundleKey) {
    const existingBundle = await prisma.notification.findFirst({
      where: {
        user_id: userId,
        bundle_key: bundleKey,
        is_read: false,
        created_at: {
          gte: new Date(Date.now() - 30 * 60 * 1000), // Last 30 minutes
        },
      },
    });

    if (existingBundle) {
      // Update bundle count instead of creating new
      return prisma.notification.update({
        where: { id: existingBundle.id },
        data: {
          bundle_count: existingBundle.bundle_count + 1,
          title: `${title.replace(/ \(\d+\)$/, '')} (${existingBundle.bundle_count + 1})`,
          created_at: new Date(), // Bump to top
        },
      });
    }
  }

  return prisma.notification.create({
    data: {
      user_id: userId,
      type,
      title,
      message,
      entity_type: entityType,
      entity_id: entityId,
      bundle_key: bundleKey,
      priority: priority || 'normal',
    },
  });
}

// Notification triggers

/**
 * The assignment notice waits until the task is available (task 5ad27fc9). Mike, 2026-11-27: "whenever a task is assigned
 * to me I get a notification in slack. I should only get the notification when it's available to me. If it's blocked I
 * should not see it until it's unblocked."; on the same card: "Same for anyone else".
 *
 * A task is held while its status is `blocked`: that is the state every blocker path sets (an unfinished blocker task at
 * create or on a new dependency, an open question that blocks the card) and the only state the release paths in
 * lib/services/dependencies.ts move a task out of. A held task sends nothing in any channel; `notifyReleasedAssignees`
 * sends it when the task is released. `tasks.assignment_noticed_user_id` records who was told, so the notice goes once.
 */
export async function notifyTaskAssigned(
  taskId: string,
  assigneeId: string,
  assignerName: string
) {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: {
      title: true,
      status: true,
      is_support: true,
      project_id: true,
      project: { select: { id: true, name: true } },
    },
  });

  if (!task) return;
  // Held: it goes out when the task is released (notifyReleasedAssignees).
  if (task.status === 'blocked') return;

  await prisma.task.update({ where: { id: taskId }, data: { assignment_noticed_user_id: assigneeId } });
  await sendTaskAssignedNotice(taskId, assigneeId, task);
}

async function sendTaskAssignedNotice(
  taskId: string,
  assigneeId: string,
  task: { title: string; is_support: boolean; project_id: string | null; project: { id: string; name: string } | null }
) {
  // Determine if this should be sent immediately or batched
  // Ad-hoc tasks (no project) and support tasks should notify immediately
  const isAdHocOrSupport = !task.project_id || task.is_support;

  await createNotification({
    userId: assigneeId,
    type: 'task_assigned',
    title: `New quest assigned: ${task.title}`,
    message: task.project ? `In pact: ${task.project.name}` : undefined,
    entityType: 'task',
    entityId: taskId,
    bundleKey: `task_assigned_${assigneeId}`,
    metadata: {
      isAdHocOrSupport,
      projectId: task.project_id,
      projectName: task.project?.name,
      taskTitle: task.title,
    },
  });
}

/**
 * The person assigned a task already knows about it (they assigned it to themselves): record them as told, so the task's
 * release later sends them no notice. Self-assignment never sent one.
 */
export async function markAssignmentNoticed(taskId: string, assigneeId: string) {
  await prisma.task.update({ where: { id: taskId }, data: { assignment_noticed_user_id: assigneeId } });
}

/**
 * These tasks just stopped being blocked: send each assignee who has not been told about the assignment its notice, once.
 * The claim (a conditional write of `assignment_noticed_user_id`) is what makes it once: a second release, or two release
 * paths racing, finds the assignee already recorded and sends nothing. Returns the ids notified.
 */
export async function notifyReleasedAssignees(taskIds: string[]): Promise<string[]> {
  if (taskIds.length === 0) return [];
  const tasks = await prisma.task.findMany({
    // Only a task that is now workable: a release that lost a race to Triage, or a close, sends nothing.
    where: { id: { in: taskIds }, is_deleted: false, assignee_id: { not: null }, status: { in: ['not_started', 'in_progress', 'review'] } },
    select: {
      id: true,
      title: true,
      assignee_id: true,
      assignment_noticed_user_id: true,
      is_support: true,
      project_id: true,
      project: { select: { id: true, name: true } },
    },
  });
  const notified: string[] = [];
  for (const t of tasks) {
    const assigneeId = t.assignee_id;
    if (!assigneeId || t.assignment_noticed_user_id === assigneeId) continue;
    const claimed = await prisma.task.updateMany({
      where: {
        id: t.id,
        assignee_id: assigneeId,
        OR: [{ assignment_noticed_user_id: null }, { assignment_noticed_user_id: { not: assigneeId } }],
      },
      data: { assignment_noticed_user_id: assigneeId },
    });
    if (claimed.count !== 1) continue;
    await sendTaskAssignedNotice(t.id, assigneeId, t);
    notified.push(t.id);
  }
  return notified;
}

export async function notifyTaskStatusChanged(
  taskId: string,
  newStatus: string,
  interestedUserIds: string[]
) {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: { title: true },
  });

  if (!task) return;

  const statusLabels: Record<string, string> = {
    triage: 'Triage',
    not_started: 'Not Started',
    in_progress: 'In Progress',
    review: 'Review',
    done: 'Done',
    blocked: 'Blocked',
    abandoned: 'Abandoned',
  };

  for (const userId of interestedUserIds) {
    await createNotification({
      userId,
      type: 'task_status_changed',
      title: `Quest "${task.title}" is now ${statusLabels[newStatus] || newStatus}`,
      entityType: 'task',
      entityId: taskId,
      bundleKey: `task_status_${userId}`,
    });
  }
}

export async function notifyReviewRequested(taskId: string, reviewerIds: string[]) {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: { title: true, assignee: { select: { name: true } } },
  });

  if (!task) return;

  for (const reviewerId of reviewerIds) {
    await createNotification({
      userId: reviewerId,
      type: 'review_requested',
      title: `Review requested: ${task.title}`,
      message: task.assignee ? `From: ${task.assignee.name}` : undefined,
      entityType: 'task',
      entityId: taskId,
    });
  }
}

export async function notifyTaskDueSoon(taskId: string, assigneeId: string) {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: { title: true, due_date: true },
  });

  if (!task || !task.due_date) return;

  await createNotification({
    userId: assigneeId,
    type: 'task_due_soon',
    title: `Quest due soon: ${task.title}`,
    message: `Due: ${task.due_date.toLocaleDateString()}`,
    entityType: 'task',
    entityId: taskId,
  });
}

export async function notifyProjectStatusChanged(
  projectId: string,
  newStatus: string,
  teamMemberIds: string[]
) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { name: true },
  });

  if (!project) return;

  const statusLabels: Record<string, string> = {
    draft: 'Draft',
    quote: 'Quote',
    ready: 'Ready',
    in_progress: 'In Progress',
    review: 'Review',
    done: 'Done',
    archived: 'Archived',
  };

  for (const userId of teamMemberIds) {
    await createNotification({
      userId,
      type: 'project_status_changed',
      title: `Commission "${project.name}" is now ${statusLabels[newStatus] || newStatus}`,
      entityType: 'project',
      entityId: projectId,
      bundleKey: `project_status_${userId}`,
    });
  }
}

export async function notifyRetainerAlert(
  clientId: string,
  clientName: string,
  hoursUsed: number,
  hoursTotal: number,
  pmUserIds: string[]
) {
  const percentUsed = Math.round((hoursUsed / hoursTotal) * 100);

  for (const userId of pmUserIds) {
    await createNotification({
      userId,
      type: 'retainer_alert',
      title: `Retainer alert: ${clientName}`,
      message: `${percentUsed}% used (${hoursUsed}/${hoursTotal} hours)`,
      entityType: 'client',
      entityId: clientId,
    });
  }
}

export async function notifyContractSent(
  contractId: string,
  accordName: string,
  recipientId: string
) {
  await createNotification({
    userId: recipientId,
    type: 'system_alert',
    title: `Contract sent: ${accordName}`,
    message: 'Contract is ready for client signing',
    entityType: 'contract',
    entityId: contractId,
    priority: 'high',
  });
}

export async function notifyContractSigned(
  accordId: string,
  accordName: string,
  pmUserId: string,
  kickoffTaskReady: boolean = false
) {
  await createNotification({
    userId: pmUserId,
    type: 'system_alert',
    title: `Contract signed: ${accordName}`,
    message: kickoffTaskReady
      ? 'Client has signed the contract. Kickoff task is ready.'
      : 'Client has signed the contract',
    entityType: 'accord',
    entityId: accordId,
    priority: 'high',
  });
}

// Ops-review B6 — the MSA-signing counterpart to notifyContractSigned above. A
// ClientMsaSignature isn't tied to a specific accord (it's a per-client agreement), so this
// notifies against the client instead. See lib/services/kickoff.ts's runSignatureKickoffAutomation
// for the caller — fired right after the kickoff task is created (or found already-deduped).
export async function notifyMsaSigned(
  clientId: string,
  clientName: string,
  pmUserId: string,
  kickoffTaskReady: boolean = false
) {
  await createNotification({
    userId: pmUserId,
    type: 'system_alert',
    title: `MSA signed: ${clientName}`,
    message: kickoffTaskReady
      ? 'Client has signed the MSA. Kickoff task is ready.'
      : 'Client has signed the MSA',
    entityType: 'client',
    entityId: clientId,
    priority: 'high',
  });
}

export async function notifyBugReported(
  taskId: string,
  taskTitle: string,
  priority: number,
  notifyUserId: string | null,
  reporterName: string
) {
  // Only notify for priority 1 (critical) or 2 (high)
  if (priority > 2 || !notifyUserId) return;

  const priorityLabel = priority === 1 ? 'Critical' : 'High';

  await createNotification({
    userId: notifyUserId,
    type: 'system_alert',
    title: `${priorityLabel} Bug Reported: ${taskTitle}`,
    message: `Reported by ${reporterName}`,
    entityType: 'task',
    entityId: taskId,
  });
}

export async function notifyAddendumSent(
  addendumId: string,
  accordName: string,
  recipientId: string
) {
  await createNotification({
    userId: recipientId,
    type: 'system_alert',
    title: `Addendum sent: ${accordName}`,
    message: 'Addendum is ready for client review',
    entityType: 'addendum',
    entityId: addendumId,
    priority: 'high',
  });
}

// Clarity Phase 4a — an urgent EmailAsk was inserted via POST /api/oracle/email-sync.
// Fires the crisis-strip trigger notification for the primary operator; the caller
// resolves that user (same email-lookup helper as /api/session-tasks' default assignee)
// and passes the id in directly — this function doesn't re-resolve it.
export async function notifyUrgentEmail(
  userId: string,
  emailAskId: string,
  fromLabel: string,
  subject: string
) {
  await createNotification({
    userId,
    type: 'oracle_urgent_email',
    title: `Urgent: ${subject}`,
    message: `From: ${fromLabel}`,
    entityType: 'email_ask',
    entityId: emailAskId,
    priority: 'critical',
  });
}

export async function notifyAddendumResponse(
  accordId: string,
  accordName: string,
  response: string,
  pmUserId: string
) {
  const statusLabels: Record<string, string> = {
    accepted: 'accepted',
    rejected: 'rejected',
    changes_requested: 'requested changes on',
  };

  await createNotification({
    userId: pmUserId,
    type: 'system_alert',
    title: `Addendum ${statusLabels[response] || response}: ${accordName}`,
    message: `Client has ${statusLabels[response] || response} the addendum`,
    entityType: 'accord',
    entityId: accordId,
    priority: 'high',
  });
}

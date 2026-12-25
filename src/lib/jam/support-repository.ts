import type { DbClient } from "@/lib/teams/team-repository";

export async function listSupportTickets(
  client: DbClient,
  eventId: string,
  teamId: string | null,
) {
  const result = await client.query<Record<string, unknown>>(
    `SELECT ticket.id::text,ticket.team_id::text AS "teamId",ticket.opened_by AS "openedBy",ticket.assigned_to AS "assignedTo",
      ticket.subject,ticket.status,ticket.created_at::text AS "createdAt",ticket.updated_at::text AS "updatedAt",
      COALESCE(jsonb_agg(jsonb_build_object('action',history.action,'actorUserId',history.actor_user_id,'value',history.value,
        'createdAt',history.created_at) ORDER BY history.id) FILTER(WHERE history.id IS NOT NULL),'[]'::jsonb) AS history
     FROM event_support_tickets ticket LEFT JOIN event_support_ticket_history history ON history.ticket_id=ticket.id
     WHERE ticket.event_id=$1::bigint AND ($2::bigint IS NULL OR ticket.team_id=$2::bigint)
     GROUP BY ticket.id ORDER BY ticket.updated_at DESC,ticket.id DESC`,
    [eventId, teamId],
  );
  return result.rows;
}

export async function createSupportTicket(
  client: DbClient,
  eventId: string,
  teamId: string,
  actorId: string,
  subject: string,
): Promise<string> {
  const row = await client.query<{ id: string }>(
    `INSERT INTO event_support_tickets(event_id,team_id,opened_by,subject)
    VALUES($1::bigint,$2::bigint,$3,$4) RETURNING id::text`,
    [eventId, teamId, actorId, subject],
  );
  await client.query(
    `INSERT INTO event_support_ticket_history(ticket_id,actor_user_id,action,value) VALUES($1::bigint,$2,'opened',$3)`,
    [row.rows[0].id, actorId, subject],
  );
  return row.rows[0].id;
}

export async function changeSupportTicket(
  client: DbClient,
  eventId: string,
  id: string,
  actorId: string,
  action: "assigned" | "answered" | "closed" | "reopened",
  value: string,
): Promise<boolean> {
  const ticket = await client.query<{ status: string }>(
    `SELECT status FROM event_support_tickets WHERE event_id=$1::bigint AND id=$2::bigint FOR UPDATE`,
    [eventId, id],
  );
  if (!ticket.rows[0]) return false;
  if (action === "assigned")
    await client.query(
      `UPDATE event_support_tickets SET assigned_to=NULLIF($3,''),updated_at=clock_timestamp() WHERE event_id=$1::bigint AND id=$2::bigint`,
      [eventId, id, value],
    );
  if (action === "answered") {
    if (ticket.rows[0].status === "closed") return false;
    await client.query(
      `UPDATE event_support_tickets SET updated_at=clock_timestamp() WHERE event_id=$1::bigint AND id=$2::bigint`,
      [eventId, id],
    );
  }
  if (action === "closed") {
    if (ticket.rows[0].status === "closed") return false;
    await client.query(
      `UPDATE event_support_tickets SET status='closed',closed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE event_id=$1::bigint AND id=$2::bigint`,
      [eventId, id],
    );
  }
  if (action === "reopened") {
    if (ticket.rows[0].status === "open") return false;
    await client.query(
      `UPDATE event_support_tickets SET status='open',closed_at=NULL,updated_at=clock_timestamp() WHERE event_id=$1::bigint AND id=$2::bigint`,
      [eventId, id],
    );
  }
  await client.query(
    `INSERT INTO event_support_ticket_history(ticket_id,actor_user_id,action,value)
    SELECT ticket.id,$2,$3,$4 FROM event_support_tickets ticket WHERE ticket.event_id=$5::bigint AND ticket.id=$1::bigint`,
    [id, actorId, action, value, eventId],
  );
  return true;
}

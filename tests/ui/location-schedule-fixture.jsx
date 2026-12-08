// The browser runner injects isolated data. No request reaches the working app.
import { createRoot } from "react-dom/client";
import { AdminLocationSchedule } from "../../components/admin/admin-location-schedule";

const qa = window.locationScheduleQa;
const client = { from(table) {
  if (table !== "location_schedule_entries") throw Error(`Unexpected table: ${table}`);
  qa.requests++;
  return {
    select() { return this; },
    order() { return this; },
    async abortSignal(signal) {
      if (signal.aborted) throw Error("Aborted");
      return qa.fail
        ? { data: null, error: { message: "Isolated read error" } }
        : { data: structuredClone(qa.entries), error: null };
    },
  };
} };

createRoot(document.getElementById("root")).render(<AdminLocationSchedule client={client} />);

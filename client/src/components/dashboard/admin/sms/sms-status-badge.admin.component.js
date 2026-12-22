import { Ban, Check, CheckCheck, CircleX, Clock, LoaderCircle, SkipForward, TriangleAlert } from "lucide-react";
import { formatSmsJobStatus } from "./sms-job-labels.admin.utils";

const colors = {
  scheduled: "bg-blue/10 text-[#2459b3]",
  processing: "bg-violet/10 text-violet",
  delivered: "bg-green/15 text-[#136539]",
  accepted: "bg-green/10 text-[#22764c]",
  failed: "bg-red/15 text-[#b92f23]",
  uncertain: "bg-orange/10 text-[#a73d0e]",
};

const icons = {
  delivered: CheckCheck,
  accepted: Check,
  scheduled: Clock,
  failed: CircleX,
  uncertain: TriangleAlert,
  cancelled: Ban,
  processing: LoaderCircle,
  skipped: SkipForward,
};

export default function SmsStatusBadge({ status }) {
  const Icon = icons[status];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${colors[status] || "bg-darkBlue/5 text-darkBlue/65"}`}>
      {Icon && <Icon aria-hidden="true" size={13} className="shrink-0" />}
      {formatSmsJobStatus(status)}
    </span>
  );
}

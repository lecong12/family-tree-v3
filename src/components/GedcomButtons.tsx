import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useConfirm } from "@/components/ConfirmDialog";
import { useToast } from "@/components/Toast";
import { IconDownload, IconUpload } from "@/components/icons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { track } from "@/lib/analytics";
import { invalidateClanData } from "@/lib/cache";
import type { ClanDetail } from "@/lib/queries/clan-detail";
import type { ParsedGedcom } from "@/lib/gedcom/parse";
import { inspectGedcom } from "@/lib/gedcom/validate";

import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
interface Props {
  clan: ClanDetail;
}

/**
 * Export + Import GEDCOM controls. Both branches dynamic-import the
 * gedcom module so the bundle isn't carried for users who never use
 * either.
 */
export function GedcomButtons({ clan }: Props) {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [preparingImport, setPreparingImport] = useState(false);

  const exportM = useMutation({
    mutationFn: async () => {
      const { downloadClanGedcom } = await import("@/lib/gedcom/exportClan");
      return downloadClanGedcom(clan);
    },
    onSuccess: (res) => {
      track("export", { kind: "gedcom" });
      toast.success(t`Đã xuất GEDCOM`, {
        description: `${res.filename} (${Math.round(res.bytes / 1024)} KB)`,
      });
    },
    onError: (e) =>
      toast.error(t`Không xuất được`, { description: (e as Error).message }),
  });

  const importM = useMutation({
    mutationFn: async (parsed: ParsedGedcom) => {
      const { importGedcomIntoClan } =
        await import("@/lib/gedcom/import");
      return importGedcomIntoClan(clan.id, parsed);
    },
    onSuccess: (res) => {
      const summary =
        t`Đã nhập ${res.personsCreated} người, ${res.familiesCreated} gia đình` +
        (res.branchesCreated ? `, ${res.branchesCreated} chi` : "") +
        (res.warnings.length
          ? t`. Có ${res.warnings.length} cảnh báo.`
          : ".");
      setImportMsg(summary);
      setImportWarnings(res.warnings);
      invalidateClanData(qc, clan.id);
      toast.success(
        res.warnings.length
          ? t`Đã nhập GEDCOM; có cảnh báo cần xem`
          : t`Đã nhập GEDCOM`,
        { description: summary, durationMs: 0 },
      );
    },
    onError: (e) =>
      toast.error(t`Không nhập được`, {
        description: (e as Error).message,
        durationMs: 0,
      }),
  });
  const importBusy = importM.isPending || preparingImport;

  async function handleImportFile(file: File) {
    setPreparingImport(true);
    setImportMsg(null);
    setImportWarnings([]);
    try {
      const text = await file.text();
      const { parseGedcom } = await import("@/lib/gedcom/parse");
      const parsed = parseGedcom(text);
      const inspection = inspectGedcom(parsed);
      if (inspection.personCount === 0) {
        throw new Error(t`Tệp GEDCOM không có dữ liệu người (INDI) hợp lệ.`);
      }
      if (inspection.errors.length) {
        throw new Error(
          t`Tệp GEDCOM có ${inspection.errors.length} lỗi cấu trúc. Ví dụ: ${inspection.errors.slice(0, 3).join(" | ")}. Dữ liệu hiện tại chưa bị thay đổi.`,
        );
      }
      if (inspection.personCount > clan.max_persons) {
        throw new Error(
          t`Tệp có ${inspection.personCount} người, vượt giới hạn ${clan.max_persons} người của dòng họ. Dữ liệu hiện tại chưa bị thay đổi.`,
        );
      }

      const preview = [
        `• ${inspection.personCount} người`,
        `• ${inspection.familyCount} gia đình`,
        `• ${inspection.relationshipCount} liên kết cha mẹ/con và vợ/chồng`,
        `• ${inspection.branchCount} chi`,
        inspection.warnings.length
          ? `• ${inspection.warnings.length} cảnh báo: ${inspection.warnings.slice(0, 2).join(" | ")}`
          : "• Không có cảnh báo cấu trúc",
        "",
        "THAO TÁC SẮP THỰC HIỆN:",
        "• Xóa khỏi cây gia phả đang hoạt động toàn bộ người, gia đình và chi hiện có.",
        "• Nhập dữ liệu mới từ tệp GEDCOM này.",
        "• Dữ liệu cũ được đánh dấu đã xóa để phục vụ khôi phục/đối soát; không xóa vật lý khỏi cơ sở dữ liệu.",
        "• Xóa và nhập nằm trong cùng một giao dịch. Nếu nhập lỗi, toàn bộ thao tác được hoàn tác và dữ liệu cũ vẫn còn nguyên.",
      ].join("\n");
      const review = await confirm({
        title: t`Rà soát dữ liệu trước khi xóa và nhập`,
        description: preview,
        confirmLabel: t`Tiếp tục`,
        cancelLabel: t`Hủy`,
        destructive: true,
      });
      if (!review) return;

      const finalConfirm = await confirm({
        title: t`Xác nhận xóa toàn bộ dữ liệu hiện có?`,
        description: `Bạn đang thay thế dữ liệu của dòng họ ${clan.name ?? ""}. Toàn bộ người, gia đình và chi đang hoạt động sẽ được đánh dấu đã xóa trước khi nhập ${inspection.personCount} người mới. Nếu giao dịch thất bại, dữ liệu cũ sẽ được khôi phục nguyên trạng.`,
        confirmLabel: t`Xóa dữ liệu cũ và nhập GEDCOM`,
        cancelLabel: t`Không xóa`,
        destructive: true,
      });
      if (finalConfirm) importM.mutate(parsed);
    } catch (e) {
      toast.error(t`Không nhập được`, {
        description: (e as Error).message,
        durationMs: 0,
      });
    } finally {
      setPreparingImport(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => exportM.mutate()}
          disabled={exportM.isPending}
        >
          <IconDownload className="h-4 w-4 mr-1.5" />
          {exportM.isPending ? t`Đang xuất…` : t`Xuất GEDCOM`}
        </Button>
        {/* Cùng `Button` size sm với nút Xuất: label là phần tử gốc (asChild) để bấm vào mở hộp chọn file. */}
        <Button
          asChild
          size="sm"
          variant="outline"
          className={
            importBusy ? "pointer-events-none opacity-50" : "cursor-pointer"
          }
        >
          <label aria-disabled={importBusy}>
            <input
              type="file"
              accept=".ged,.gedcom,text/plain"
              className="sr-only"
              disabled={importBusy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void handleImportFile(file);
              }}
            />
            <IconUpload className="h-4 w-4 mr-1.5" />
            {importBusy ? t`Đang nhập…` : t`Nhập GEDCOM`}
          </label>
        </Button>
      </div>
      {exportM.error && (
        <Alert variant="destructive">
          <AlertDescription>
            {(exportM.error as Error).message}
          </AlertDescription>
        </Alert>
      )}
      {importM.error && (
        <Alert variant="destructive">
          <AlertDescription>
            {(importM.error as Error).message}
          </AlertDescription>
        </Alert>
      )}
      {importMsg && (
        <Alert variant={importWarnings.length ? "warning" : "success"}>
          <AlertDescription>
            <p>{importMsg}</p>
            {importWarnings.length > 0 && (
              <ul className="mt-2 list-disc pl-5">
                {importWarnings.slice(0, 5).map((warning, index) => (
                  <li key={`${warning}-${index}`}>{warning}</li>
                ))}
                {importWarnings.length > 5 && (
                  <li>{t`${importWarnings.length - 5} cảnh báo khác.`}</li>
                )}
              </ul>
            )}
          </AlertDescription>
        </Alert>
      )}
      <p className="text-xs text-muted-foreground">
        <Trans>
          <Trans>
            <Trans>
              GEDCOM 5.5.1 là chuẩn trao đổi dữ liệu phả hệ. Khi nhập, bạn sẽ
              được xác nhận riêng trước khi xóa dữ liệu đang hoạt động và thay
              bằng dữ liệu trong tệp. Dữ liệu cũ được đánh dấu đã xóa, không
              bị xóa vật lý; nếu nhập lỗi, giao dịch sẽ hoàn tác.
            </Trans>
          </Trans>
        </Trans>
      </p>
    </div>
  );
}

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
      const { importGedcomIntoClan, replaceClanDirectory } =
        await import("@/lib/gedcom/import");
      await replaceClanDirectory(clan.id);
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
      if (res.warnings.length) {
        toast.error(t`GEDCOM chỉ được nhập một phần`, {
          description: summary,
          durationMs: 0,
        });
      } else {
        toast.success(t`Đã nhập GEDCOM`, {
          description: summary,
          durationMs: 0,
        });
      }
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
      if (parsed.indis.length === 0) {
        throw new Error(t`Tệp GEDCOM không có dữ liệu người để nhập.`);
      }
      if (parsed.indis.length > clan.max_persons) {
        throw new Error(
          t`Tệp có ${parsed.indis.length} người, vượt giới hạn ${clan.max_persons} người của dòng họ. Dữ liệu hiện tại chưa bị thay đổi.`,
        );
      }

      const ok = await confirm({
        title: t`Thay thế dữ liệu cây gia phả?`,
        description: t`Người, gia đình và chi hiện có sẽ được thay thế bằng dữ liệu trong tệp GEDCOM.`,
        confirmLabel: t`Thay thế`,
        destructive: true,
      });
      if (ok) importM.mutate(parsed);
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
              GEDCOM 5.5.1 là chuẩn trao đổi dữ liệu phả hệ. Nhập sẽ thay thế
              người, gia đình và chi hiện có bằng dữ liệu trong tệp.
            </Trans>
          </Trans>
        </Trans>
      </p>
    </div>
  );
}

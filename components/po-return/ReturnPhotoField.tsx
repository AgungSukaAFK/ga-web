"use client";

import { useState } from "react";
import { FileText, X } from "lucide-react";
import { FileDropzone } from "@/components/file-dropzone";
import { Attachment } from "@/type";
import { uploadAttachmentDirect } from "@/lib/uploadDirect";
import { getAttachmentSizeError, getUploadErrorMessage, resolveAttachmentUrl } from "@/lib/attachments";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

const isImage = (a: Attachment) => /\.(png|jpe?g|gif|webp|heic|bmp)$/i.test(a.name || a.url);

/**
 * Bukti foto/dokumen retur - langsung diunggah saat dipilih, jadi nilai
 * `value` selalu berisi URL yang siap dikirim ke RPC.
 */
export function ReturnPhotoField({
  value,
  onChange,
  pathPrefix,
  required,
  title = "Foto bukti barang",
  hint = "Seret foto ke sini, klik untuk memilih, atau ambil foto",
  acceptDocs,
  disabled,
  className,
}: {
  value: Attachment[];
  onChange: (next: Attachment[]) => void;
  pathPrefix: string;
  required?: boolean;
  title?: string;
  hint?: string;
  /** Boleh PDF/dokumen (bukti transfer, surat jalan) selain foto. */
  acceptDocs?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const [uploading, setUploading] = useState(false);

  const handleFiles = async (files: File[]) => {
    setUploading(true);
    const added: Attachment[] = [];
    try {
      for (const file of files) {
        const sizeError = getAttachmentSizeError(file);
        if (sizeError) {
          toast.error(`${file.name} terlalu besar`, { description: sizeError });
          continue;
        }
        const path = `${pathPrefix}/${Date.now()}_${file.name.replace(/[^\w.\-]+/g, "_")}`;
        const result = await uploadAttachmentDirect(file, path);
        if (!result.success) {
          toast.error(`Gagal mengunggah ${file.name}`, { description: result.message });
          continue;
        }
        added.push({ url: result.url, name: file.name });
      }
    } catch (err) {
      toast.error("Gagal mengunggah", { description: getUploadErrorMessage(err) });
    } finally {
      setUploading(false);
    }
    if (added.length) onChange([...value, ...added]);
  };

  return (
    <div className={cn("space-y-2", className)}>
      <FileDropzone
        multiple
        camera
        accept={acceptDocs ? "image/*,.pdf,.doc,.docx,.xls,.xlsx" : "image/*"}
        onFiles={handleFiles}
        loading={uploading}
        disabled={disabled}
        title={`${title}${required ? " *" : ""}`}
        hint={hint}
      />
      {value.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {value.map((a, i) => (
            <div
              key={`${a.url}-${i}`}
              className="group relative h-16 w-16 overflow-hidden rounded-md border bg-muted"
              title={a.name}
            >
              {isImage(a) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={resolveAttachmentUrl(a.url)} alt={a.name} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-1 p-1 text-[10px] text-muted-foreground">
                  <FileText className="h-5 w-5" />
                  <span className="line-clamp-1 break-all">{a.name}</span>
                </div>
              )}
              {!disabled && (
                <button
                  type="button"
                  aria-label={`Hapus ${a.name}`}
                  onClick={() => onChange(value.filter((_, j) => j !== i))}
                  className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white opacity-90 hover:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Thumbnail bukti (read-only). */
export function ReturnAttachmentStrip({ attachments, size = 48 }: { attachments: Attachment[]; size?: number }) {
  if (!attachments?.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {attachments.map((a, i) => (
        <a
          key={`${a.url}-${i}`}
          href={resolveAttachmentUrl(a.url)}
          target="_blank"
          rel="noreferrer"
          className="overflow-hidden rounded border bg-muted hover:ring-2 hover:ring-primary/40"
          style={{ width: size, height: size }}
          title={a.name}
        >
          {isImage(a) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={resolveAttachmentUrl(a.url)} alt={a.name} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-muted-foreground">
              <FileText className="h-4 w-4" />
            </div>
          )}
        </a>
      ))}
    </div>
  );
}

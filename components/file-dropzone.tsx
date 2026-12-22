"use client";

import { useRef } from "react";
import { Camera, Loader2, UploadCloud, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useFileDrop } from "@/hooks/use-file-drop";
import { cn } from "@/lib/utils";

// Kamera HP sering memberi nama yang sama utk semua foto (iPhone: "image.jpg"),
// jadi diberi nama berdasarkan waktu supaya bisa dibedakan di daftar lampiran.
function renameCameraPhoto(file: File): File {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const ext = file.name.includes(".") ? file.name.split(".").pop() : "jpg";
  return new File([file], `Foto-${stamp}.${ext}`, { type: file.type });
}

interface FileDropzoneProps {
  onFiles: (files: File[]) => void;
  id?: string;
  multiple?: boolean;
  accept?: string;
  disabled?: boolean;
  /** Sedang mengunggah: kotak terkunci dan menampilkan spinner. */
  loading?: boolean;
  title?: string;
  hint?: string;
  /** Untuk file yang baru diunggah saat form disubmit, supaya tetap kelihatan
   * apa yang sudah dipilih. */
  selectedFiles?: File[] | null;
  /** Tampilkan tombol "Ambil Foto" yang langsung membuka kamera belakang.
   * Hanya muncul di perangkat layar sentuh (HP/tablet). */
  camera?: boolean;
  className?: string;
}

export function FileDropzone({
  onFiles,
  id,
  multiple,
  accept,
  disabled,
  loading,
  title = "Seret & lepas file, atau klik untuk memilih",
  hint,
  selectedFiles,
  camera,
  className,
}: FileDropzoneProps) {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const locked = disabled || loading;
  const { isDragging, dropProps } = useFileDrop({
    onFiles,
    multiple,
    accept,
    disabled: locked,
  });
  const selectedNames = selectedFiles?.map((file) => file.name).join(", ");

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    // Reset supaya file yang sama bisa dipilih lagi.
    e.target.value = "";
    if (files.length > 0) onFiles(files);
  };

  const handleCameraChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const photos = Array.from(e.target.files ?? []).map(renameCameraPhoto);
    e.target.value = "";
    if (photos.length === 0) return;
    // Kamera hanya memberi satu foto per jepretan. Kalau boleh banyak file,
    // tambahkan ke pilihan yang ada, jangan menggantikannya.
    onFiles(multiple ? [...(selectedFiles ?? []), ...photos] : photos);
  };

  const dropzone = (
    <label
      {...dropProps}
      className={cn(
        "relative flex items-center gap-3 rounded-lg border-2 border-dashed px-4 py-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
        locked ? "cursor-not-allowed opacity-60" : "cursor-pointer",
        isDragging
          ? "border-primary bg-primary/5"
          : "border-muted-foreground/25",
        !locked && !isDragging && "hover:border-primary/50 hover:bg-muted/40",
        !camera && className,
      )}
    >
      <input
        id={id}
        type="file"
        multiple={multiple}
        accept={accept}
        disabled={locked}
        className="sr-only"
        onChange={handleInputChange}
      />
      {loading ? (
        <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" />
      ) : (
        <UploadCloud className="h-5 w-5 shrink-0 text-primary" />
      )}
      <div className="min-w-0 text-sm">
        <p className="font-medium">
          {loading
            ? "Mengunggah..."
            : isDragging
              ? "Lepaskan file di sini"
              : title}
        </p>
        {selectedNames ? (
          <p className="truncate text-xs text-primary" title={selectedNames}>
            {selectedNames}
          </p>
        ) : (
          hint && <p className="text-xs text-muted-foreground">{hint}</p>
        )}
      </div>
    </label>
  );

  if (!camera) return dropzone;

  return (
    <div className={cn("space-y-2", className)}>
      {dropzone}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        disabled={locked}
        className="hidden"
        onChange={handleCameraChange}
      />
      <Button
        type="button"
        variant="outline"
        className="hidden h-11 w-full pointer-coarse:flex"
        disabled={locked}
        onClick={() => cameraInputRef.current?.click()}
      >
        <Camera className="mr-2 h-4 w-4" />
        {multiple && selectedFiles?.length ? "Tambah Foto" : "Ambil Foto"}
      </Button>
      {multiple && !!selectedFiles?.length && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          disabled={locked}
          onClick={() => onFiles([])}
        >
          <X className="mr-1 h-4 w-4" />
          Kosongkan pilihan ({selectedFiles.length} file)
        </Button>
      )}
    </div>
  );
}

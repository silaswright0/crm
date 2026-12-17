"use client";

import { useMemo, useRef, useState } from "react";
import { sendMail } from "@/lib/actions";
import { MAX_IMAGE_BYTES, MAX_IMAGES, MAX_IMAGES_TOTAL, imageName, renderMarkdown } from "@/lib/markdown";
import { PendingButton } from "@/components/pending-button";
import { buttonClass, fieldClass, labelClass } from "@/components/ui";

type Person = { id: string; name: string; email: string | null };

function size(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** The Write box: Markdown with a preview, and up to five images. */
export function MailCompose({ people, disabled }: { people: Person[]; disabled: boolean }) {
  const [body, setBody] = useState("");
  const [tab, setTab] = useState<"write" | "preview">("write");
  const [files, setFiles] = useState<File[]>([]);
  const picker = useRef<HTMLInputElement>(null);

  const names = useMemo(() => files.map((file, index) => imageName(file.name, index)), [files]);
  const previews = useMemo(() => files.map((file) => URL.createObjectURL(file)), [files]);
  // The preview shows attached images from the browser's own copy; the letter uses inline content ids.
  const html = useMemo(() => (tab === "preview" ? renderMarkdown(body, new Map(names.map((name, index) => [name, `preview-${index}`]))) : ""), [tab, body, names]);
  const shown = useMemo(() => html.replace(/src="cid:preview-(\d+)"/g, (_, index: string) => `src="${previews[Number(index)] ?? ""}"`), [html, previews]);
  const total = files.reduce((sum, file) => sum + file.size, 0);
  const tooMany = files.length > MAX_IMAGES;
  const tooBig = total > MAX_IMAGES_TOTAL || files.some((file) => file.size > MAX_IMAGE_BYTES);

  function choose(list: FileList | null) {
    const picked = [...files, ...Array.from(list ?? [])];
    setFiles(picked);
    // The form sends what the input holds, so it is kept in step with the list shown.
    const transfer = new DataTransfer();
    picked.forEach((file) => transfer.items.add(file));
    if (picker.current) picker.current.files = transfer.files;
  }

  function remove(index: number) {
    const left = files.filter((_, position) => position !== index);
    setFiles(left);
    const transfer = new DataTransfer();
    left.forEach((file) => transfer.items.add(file));
    if (picker.current) picker.current.files = transfer.files;
  }

  return (
    <form action={sendMail} className="max-w-2xl space-y-3">
      <fieldset disabled={disabled} className="space-y-3">
        <label className="block">
          <span className={labelClass}>To</span>
          <input name="to" type="email" required list="book-emails" placeholder="ada@northglass.studio" className={fieldClass} />
          <datalist id="book-emails">
            {people.map((person) =>
              person.email ? (
                <option key={person.id} value={person.email}>
                  {person.name}
                </option>
              ) : null,
            )}
          </datalist>
        </label>
        <label className="block">
          <span className={labelClass}>Subject</span>
          <input name="subject" required className={fieldClass} />
        </label>
        <div>
          <div className="flex items-end justify-between gap-3">
            <span className={labelClass}>Letter</span>
            <div role="tablist" aria-label="Letter view" className="mb-1.5 flex gap-1 text-xs">
              {(["write", "preview"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  role="tab"
                  aria-selected={tab === option}
                  onClick={() => setTab(option)}
                  className={`px-2 py-0.5 ${tab === option ? "bg-ink text-paper" : "text-muted hover:text-ink"}`}
                >
                  {option === "write" ? "Write" : "Preview"}
                </button>
              ))}
            </div>
          </div>
          <textarea
            name="body"
            required
            rows={10}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            className={`${fieldClass} ${tab === "preview" ? "hidden" : ""}`}
          />
          {tab === "preview" ? (
            body.trim() ? (
              // Built by renderMarkdown, which escapes the text and allows only a few plain tags.
              <div className="min-h-[14rem] border border-line bg-paper p-4" dangerouslySetInnerHTML={{ __html: shown }} />
            ) : (
              <p className="min-h-[14rem] border border-line bg-paper p-4 text-sm text-muted">Nothing to preview yet.</p>
            )
          ) : null}
          <p className="mt-1.5 text-[11px] leading-5 text-muted">
            Markdown works: **bold**, *italic*, [a link](https://…), - lists, # headings, &gt; quotes. The recipient gets it formatted, with the text as
            you typed it alongside.
          </p>
        </div>

        <div className="relative">
          <span className={labelClass}>Images</span>
          <input
            ref={picker}
            name="images"
            type="file"
            multiple
            accept="image/png,image/jpeg,image/gif,image/webp"
            className="sr-only"
            onChange={(event) => choose(event.target.files)}
          />
          {files.length ? (
            <ul className="mb-2 divide-y divide-line border-y border-line text-sm">
              {files.map((file, index) => (
                <li key={`${file.name}-${index}`} className="flex items-center gap-3 py-2">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a local preview of a file being attached */}
                  <img src={previews[index]} alt="" className="h-10 w-10 shrink-0 border border-line object-cover" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{names[index]}</span>
                    <code className="block truncate font-mono text-[11px] text-muted">![]({names[index]})</code>
                  </span>
                  <span className="font-mono text-[11px] text-muted">{size(file.size)}</span>
                  <button type="button" onClick={() => remove(index)} className="text-xs text-muted underline underline-offset-2 hover:text-ink">
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <button type="button" onClick={() => picker.current?.click()} className="text-sm text-lacquer underline underline-offset-2">
            Attach images
          </button>
          <p className="mt-1.5 text-[11px] leading-5 text-muted">
            PNG, JPEG, GIF, or WebP; up to {MAX_IMAGES} images, {size(MAX_IMAGES_TOTAL)} in all. Each is attached; put its <code className="font-mono">![](name)</code> line in
            the letter to show it there too.
          </p>
          {tooMany || tooBig ? (
            <p role="alert" className="mt-1.5 text-sm text-lacquer">
              {tooMany ? `At most ${MAX_IMAGES} images.` : `Images can be ${size(MAX_IMAGE_BYTES)} each and ${size(MAX_IMAGES_TOTAL)} in all.`} Remove some to send.
            </p>
          ) : null}
        </div>

        <PendingButton className={buttonClass} pending="Sending…" disabled={tooMany || tooBig}>
          Send
        </PendingButton>
      </fieldset>
    </form>
  );
}

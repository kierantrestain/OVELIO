'use client';

// Simple writing mode for the Email Studio (O3C-13). Lists the email's words, buttons and images in reading order as
// plain fields, editing the same GrapesJS components the canvas shows, so nothing has to round-trip through another
// format. Text that carries formatting (bold, links, colours, lists) is not flattened: it is listed with a note and a
// button that selects it in the canvas, where its formatting is preserved. Blocks with no simple fields (social icons,
// raw HTML, spacers, dividers) are left untouched.
import { Crosshair, ImageIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Component, Editor } from 'grapesjs';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';

type Field =
  | { kind: 'text'; component: Component; value: string; heading: boolean }
  | { kind: 'formatted'; component: Component; preview: string }
  | { kind: 'button'; component: Component; label: string; href: string }
  | { kind: 'image'; component: Component; src: string; alt: string; href: string };

const plainMarkup = /^(?:[^<]|<br\s*\/?>|<\/?p>)*$/i;
const decode = (html: string) => html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p>/gi, '\n\n').replace(/<\/?p>/gi, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const encode = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');

/** Reads the fields from the current component tree. Exported for unit tests. */
export function readFields(editor: Pick<Editor, 'getWrapper'>): Field[] {
  const wrapper = editor.getWrapper();
  if (!wrapper) return [];
  return wrapper.find('mj-text, mj-button, mj-image').map((component): Field => {
    const type = component.get('tagName') ?? component.get('type');
    const attributes = component.getAttributes() as Record<string, string | undefined>;
    if (type === 'mj-image') return { kind: 'image', component, src: String(attributes.src ?? component.get('src') ?? ''), alt: attributes.alt ?? '', href: attributes.href ?? '' };
    const inner = component.getInnerHTML().trim();
    if (type === 'mj-button') return { kind: 'button', component, label: decode(inner.replace(/<[^>]*>/g, '')), href: attributes.href ?? '' };
    if (plainMarkup.test(inner)) return { kind: 'text', component, value: decode(inner), heading: Number(String(attributes['font-size'] ?? '0').replace(/\D/g, '')) >= 22 };
    return { kind: 'formatted', component, preview: decode(inner.replace(/<(?!br|\/?p)[^>]*>/gi, '')).slice(0, 160) };
  });
}

export function WritePanel({ editor, onPickImage }: { editor: Editor | null; onPickImage: () => void }) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!editor) return;
    const bump = () => setRevision(value => value + 1);
    editor.on('component:add component:remove component:update undo redo load', bump);
    return () => { editor.off('component:add component:remove component:update undo redo load', bump); };
  }, [editor]);
  void revision;
  const fields = editor ? readFields(editor) : [];
  const focus = (component: Component) => {
    editor?.select(component);
    component.view?.el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  if (!editor) return null;
  if (!fields.length) return <p className="ov-studio-hint">This email has no text, buttons or images yet. Add blocks from the Blocks tab.</p>;
  const formatted = fields.filter(field => field.kind === 'formatted').length;
  return <div className="ov-studio-write">
    <p className="ov-studio-hint">Edit the words, buttons and images in reading order. Changes appear on the canvas and save automatically.</p>
    {formatted ? <p className="ov-studio-hint" role="note">{formatted} formatted text {formatted === 1 ? 'block keeps' : 'blocks keep'} bold, links or colours, so {formatted === 1 ? 'it is' : 'they are'} edited on the canvas to avoid losing formatting.</p> : null}
    <ol>
      {fields.map((field, index) => <li key={field.component.getId() + ':' + index}>
        {field.kind === 'text' ? <TextArea label={field.heading ? `Heading ${index + 1}` : `Text ${index + 1}`} rows={field.heading ? 2 : 4} value={field.value}
          onChange={value => field.component.components(encode(value))} /> : null}
        {field.kind === 'formatted' ? <div className="ov-studio-write-formatted">
          <Text type="supporting" weight="semibold">Formatted text {index + 1}</Text>
          <Text type="supporting" color="secondary">{field.preview || 'Formatted content'}</Text>
          <Button size="sm" variant="ghost" icon={<Crosshair size={14} />} label="Edit on canvas" onClick={() => focus(field.component)} />
        </div> : null}
        {field.kind === 'button' ? <div className="ov-studio-write-group">
          <TextInput label={`Button ${index + 1} label`} value={field.label} onChange={value => field.component.components(encode(value))} />
          <TextInput label="Button link" type="url" value={field.href} placeholder="https://" onChange={value => field.component.addAttributes({ href: value })} />
        </div> : null}
        {field.kind === 'image' ? <div className="ov-studio-write-group">
          <Text type="supporting" weight="semibold">Image {index + 1}</Text>
          <TextInput label="Image description (alt text)" value={field.alt} description={field.alt ? undefined : 'Describe the image for people who cannot see it.'}
            onChange={value => field.component.addAttributes({ alt: value })} />
          <TextInput label="Image link (optional)" type="url" value={field.href} placeholder="https://" onChange={value => value ? field.component.addAttributes({ href: value }) : field.component.removeAttributes('href')} />
          <Button size="sm" icon={<ImageIcon size={14} />} label="Replace image" onClick={() => { focus(field.component); onPickImage(); }} />
        </div> : null}
      </li>)}
    </ol>
  </div>;
}

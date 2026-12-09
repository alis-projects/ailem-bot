import { useEffect, useRef } from 'react';
import Quill from 'quill';
import 'quill/dist/quill.snow.css';

const toolbar = [
  ['bold', 'italic', 'underline'],
  [{ list: 'ordered' }, { list: 'bullet' }],
  ['clean']
];

export default function RichTextEditor({ value, onChange, label, placeholder }) {
  const host = useRef(null);
  const editor = useRef(null);
  const lastValue = useRef(null);
  const change = useRef(onChange);

  useEffect(() => {
    change.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const wrapper = host.current;
    const container = document.createElement('div');
    wrapper.append(container);
    const quill = new Quill(container, { theme: 'snow', modules: { toolbar }, placeholder });
    quill.root.setAttribute('role', 'textbox');
    quill.root.setAttribute('aria-label', label);
    quill.root.setAttribute('aria-multiline', 'true');
    editor.current = quill;
    lastValue.current = null;

    function handleChange(_delta, _previous, source) {
      if (source !== Quill.sources.USER) return;
      // Quill 2 uses <ol> for all lists in the editor. Its export restores
      // semantic <ul>/<ol> for the storefront, which does not run Quill.
      // Keep word wrapping in normal HTML. Leave extra spaces in a run and
      // spaces inside attributes alone.
      const html = quill.getSemanticHTML().replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>|&nbsp;(?!&nbsp;)/g,
        part => part === '&nbsp;' ? ' ' : part);
      lastValue.current = html;
      change.current(html);
    }

    quill.on('text-change', handleChange);
    return () => {
      quill.off('text-change', handleChange);
      editor.current = null;
      // Quill mounts its toolbar and editor as siblings inside our host.
      wrapper.replaceChildren();
    };
  }, [label, placeholder]);

  useEffect(() => {
    const quill = editor.current;
    if (!quill || lastValue.current === value) return;
    lastValue.current = value;
    // Loading old HTML updates the editor only. Keep the original string in
    // the form until the admin actually edits this field.
    quill.setContents(quill.clipboard.convert({ html: value }), Quill.sources.SILENT);
    quill.history.clear();
  }, [value, label, placeholder]);

  return <div ref={host} className="rounded-lg" style={{ background: 'var(--surface)' }} />;
}

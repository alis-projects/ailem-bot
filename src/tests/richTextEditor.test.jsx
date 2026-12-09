// @vitest-environment jsdom
import { StrictMode, useState } from 'react';
import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import Quill from 'quill';
import RichTextEditor from '../components/admin/shared/RichTextEditor';

const legacyHtml = '<p><strong>Paxta</strong> va <em>zig‘ir</em></p>\n<ul><li><u>Oq</u></li><li>Moviy</li></ul>\n<ol><li>Yuvish</li></ol>';

function currentEditor() {
  return Quill.find(screen.getByRole('textbox', { name: 'Tavsif' }).closest('.ql-container'));
}

describe('RichTextEditor', () => {
  it('loads and replaces legacy HTML in the editor without reporting a form edit', () => {
    const onChange = vi.fn();
    const { rerender } = render(<RichTextEditor label="Tavsif" value={legacyHtml} onChange={onChange} />);
    expect(screen.getByRole('textbox', { name: 'Tavsif' })).toHaveTextContent('Paxta va zig‘ir');
    expect(currentEditor().root.querySelector('li[data-list="bullet"]')).toHaveTextContent('Oq');
    expect(onChange).not.toHaveBeenCalled();

    rerender(<RichTextEditor label="Tavsif" value="" onChange={onChange} />);
    expect(currentEditor().getText()).toBe('\n');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('preserves the existing formats and exports semantic lists on a user edit', () => {
    const onChange = vi.fn();
    function Form() {
      const [value, setValue] = useState(legacyHtml);
      return <RichTextEditor label="Tavsif" value={value} onChange={html => { onChange(html); setValue(html); }} />;
    }

    const { container, unmount } = render(<StrictMode><Form /></StrictMode>);
    const quill = currentEditor();
    expect(container.querySelectorAll('.ql-toolbar')).toHaveLength(1);
    act(() => quill.insertText(0, '✓ ', Quill.sources.USER));
    expect(currentEditor()).toBe(quill);
    expect(onChange).toHaveBeenCalledTimes(1);

    const parsed = new DOMParser().parseFromString(onChange.mock.calls[0][0], 'text/html');
    expect(parsed.querySelector('p')?.textContent).toBe('✓ Paxta va zig‘ir');
    expect(parsed.querySelector('strong')?.textContent).toContain('Paxta');
    expect(parsed.querySelector('em')?.textContent).toBe('zig‘ir');
    expect(parsed.querySelector('ul > li > u')?.textContent).toBe('Oq');
    expect(parsed.querySelector('ol > li')?.textContent).toBe('Yuvish');
    expect(parsed.querySelector('[data-list]')).toBeNull();

    unmount();
    act(() => quill.insertText(0, 'detached', Quill.sources.USER));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

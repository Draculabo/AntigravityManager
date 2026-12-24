import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Cpu, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/shared/ui/utils';

const VIEWPORT_PADDING = 12;
const SIDE_OFFSET = 6;
const MAX_POPUP_HEIGHT = 320;
const MIN_POPUP_HEIGHT = 120;
const MIN_POPUP_WIDTH = 240;
const MAX_POPUP_WIDTH = 420;
const FLIP_THRESHOLD = 200;

export interface PlaygroundModelOption {
  id: string;
  name: string;
}

export interface PlaygroundModelPickerProps {
  id: string;
  value: string;
  onValueChange: (value: string) => void;
  models: ReadonlyArray<PlaygroundModelOption>;
  placeholder?: string;
  disabled?: boolean;
  triggerClassName?: string;
  iconSize?: number;
}

interface PopupLayout {
  left: number;
  width: number;
  maxWidth: number;
  maxHeight: number;
  placement: 'top' | 'bottom';
  top?: number;
  bottom?: number;
}

function computePopupLayout(triggerRect: DOMRect): PopupLayout {
  const viewportWidth = window.innerWidth > 0 ? window.innerWidth : 1280;
  const viewportHeight = window.innerHeight > 0 ? window.innerHeight : 800;
  const maxAllowedWidth = Math.max(160, viewportWidth - VIEWPORT_PADDING * 2);
  const maxWidth = Math.round(Math.min(MAX_POPUP_WIDTH, maxAllowedWidth));
  const width = Math.round(
    Math.min(maxWidth, Math.max(triggerRect.width, Math.min(MIN_POPUP_WIDTH, maxWidth))),
  );
  const left = Math.round(
    Math.max(
      VIEWPORT_PADDING,
      Math.min(triggerRect.left, viewportWidth - width - VIEWPORT_PADDING),
    ),
  );
  const spaceBelow = viewportHeight - triggerRect.bottom - VIEWPORT_PADDING - SIDE_OFFSET;
  const spaceAbove = triggerRect.top - VIEWPORT_PADDING - SIDE_OFFSET;
  const openUpward = spaceBelow < FLIP_THRESHOLD && spaceAbove > spaceBelow;
  const availableSpace = openUpward ? spaceAbove : spaceBelow;
  const maxViewportHeight = Math.max(
    80,
    Math.floor(Math.min(MAX_POPUP_HEIGHT, viewportHeight - VIEWPORT_PADDING * 2)),
  );

  if (availableSpace >= MIN_POPUP_HEIGHT) {
    const maxHeight = Math.floor(Math.min(MAX_POPUP_HEIGHT, availableSpace));
    if (openUpward) {
      return {
        left,
        width,
        maxWidth,
        maxHeight,
        placement: 'top',
        bottom: Math.round(
          Math.max(VIEWPORT_PADDING, viewportHeight - triggerRect.top + SIDE_OFFSET),
        ),
      };
    }

    return {
      left,
      width,
      maxWidth,
      maxHeight,
      placement: 'bottom',
      top: Math.round(Math.max(VIEWPORT_PADDING, triggerRect.bottom + SIDE_OFFSET)),
    };
  }

  const maxHeight = maxViewportHeight;
  const top = Math.round(
    Math.max(
      VIEWPORT_PADDING,
      Math.min(triggerRect.bottom + SIDE_OFFSET, viewportHeight - VIEWPORT_PADDING - maxHeight),
    ),
  );

  return {
    left,
    width,
    maxWidth,
    maxHeight,
    placement: openUpward ? 'top' : 'bottom',
    top,
  };
}

export const PlaygroundModelPicker: React.FC<PlaygroundModelPickerProps> = ({
  id,
  value,
  onValueChange,
  models,
  placeholder,
  disabled = false,
  triggerClassName,
  iconSize = 13,
}) => {
  const { t } = useTranslation();
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const clearButtonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [layout, setLayout] = useState<PopupLayout | null>(null);

  const isOpen = open && !disabled;

  const selectedModel = useMemo(
    () => models.find((model) => model.id === value) ?? null,
    [models, value],
  );

  const normalizedQuery = query.trim().toLowerCase();
  const filteredModels = useMemo(() => {
    if (!normalizedQuery) {
      return models;
    }
    return models.filter(
      (model) =>
        model.name.toLowerCase().includes(normalizedQuery) ||
        model.id.toLowerCase().includes(normalizedQuery),
    );
  }, [models, normalizedQuery]);

  // Derive active option from model ID rather than index so filtering never leaves a stale cursor.
  const activeModelId = useMemo(() => {
    if (filteredModels.length === 0) {
      return null;
    }
    if (highlightedId !== null && filteredModels.some((model) => model.id === highlightedId)) {
      return highlightedId;
    }
    if (!normalizedQuery && filteredModels.some((model) => model.id === value)) {
      return value;
    }
    return filteredModels[0].id;
  }, [filteredModels, highlightedId, normalizedQuery, value]);

  const activeIndex = activeModelId
    ? filteredModels.findIndex((model) => model.id === activeModelId)
    : -1;
  const activeOptionId = activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined;

  const closePicker = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    setQuery('');
    setHighlightedId(null);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const selectModel = useCallback(
    (modelId: string) => {
      onValueChange(modelId);
      closePicker(true);
    },
    [closePicker, onValueChange],
  );

  const updateLayout = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) {
      return;
    }
    setLayout(computePopupLayout(trigger.getBoundingClientRect()));
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) {
      return;
    }
    updateLayout();

    const handleResize = () => {
      updateLayout();
    };
    const handleScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && popupRef.current?.contains(target)) {
        return;
      }
      updateLayout();
    };

    window.addEventListener('resize', handleResize);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [isOpen, updateLayout]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    searchInputRef.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !activeOptionId) {
      return;
    }
    const list = listRef.current;
    if (!list) {
      return;
    }
    const optionElement = document.getElementById(activeOptionId);
    if (optionElement && list.contains(optionElement)) {
      optionElement.scrollIntoView?.({ block: 'nearest' });
    }
  }, [activeOptionId, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handlePointerDown = (event: PointerEvent | MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }
      if (triggerRef.current?.contains(target) || popupRef.current?.contains(target)) {
        return;
      }
      closePicker(false);
    };

    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }
      if (triggerRef.current?.contains(target) || popupRef.current?.contains(target)) {
        return;
      }
      closePicker(false);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('focusin', handleFocusIn);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('focusin', handleFocusIn);
    };
  }, [closePicker, isOpen]);

  const handleTriggerClick = () => {
    if (isOpen) {
      closePicker(true);
      return;
    }
    setOpen(true);
  };

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!isOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      setOpen(true);
      return;
    }
    if (isOpen && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closePicker(true);
    }
  };

  const handleClearSearch = () => {
    setQuery('');
    setHighlightedId(null);
    searchInputRef.current?.focus();
  };

  const handlePopupKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (filteredModels.length > 0) {
        const nextIndex = (activeIndex + 1) % filteredModels.length;
        setHighlightedId(filteredModels[nextIndex].id);
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (filteredModels.length > 0) {
        const nextIndex = (activeIndex - 1 + filteredModels.length) % filteredModels.length;
        setHighlightedId(filteredModels[nextIndex].id);
      }
      return;
    }
    if (event.key === 'Enter') {
      if (event.target === clearButtonRef.current) {
        return;
      }
      event.preventDefault();
      if (activeIndex >= 0 && activeIndex < filteredModels.length) {
        selectModel(filteredModels[activeIndex].id);
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closePicker(true);
    }
  };

  const triggerLabel = selectedModel
    ? selectedModel.name || selectedModel.id
    : (placeholder ?? t('playground.select-model'));

  const popupStyle: React.CSSProperties = layout
    ? {
        position: 'fixed',
        left: `${layout.left}px`,
        width: `${layout.width}px`,
        maxWidth: `${layout.maxWidth}px`,
        maxHeight: `${layout.maxHeight}px`,
        top: layout.top !== undefined ? `${layout.top}px` : undefined,
        bottom: layout.bottom !== undefined ? `${layout.bottom}px` : undefined,
      }
    : {
        position: 'fixed',
        left: `${VIEWPORT_PADDING}px`,
        maxHeight: `${MAX_POPUP_HEIGHT}px`,
      };

  const popover =
    isOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={popupRef}
            data-placement={layout?.placement ?? 'bottom'}
            style={popupStyle}
            onKeyDown={handlePopupKeyDown}
            className="bg-popover text-popover-foreground border-border z-50 flex flex-col overflow-hidden rounded-xl border shadow-lg"
          >
            <div className="border-border bg-muted/30 shrink-0 border-b p-2.5">
              <div className="relative">
                <Search
                  size={14}
                  className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2"
                  aria-hidden="true"
                />
                <Input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setHighlightedId(null);
                  }}
                  placeholder={t('settings.autoSwitchModels.searchPlaceholder')}
                  aria-label={t('settings.autoSwitchModels.searchPlaceholder')}
                  aria-controls={listboxId}
                  aria-activedescendant={activeOptionId}
                  autoComplete="off"
                  spellCheck={false}
                  className="bg-background h-8 pr-8 pl-8 text-xs"
                />
                {query.length > 0 && (
                  <Button
                    ref={clearButtonRef}
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t('session-activity.clear-search')}
                    onClick={handleClearSearch}
                    className="text-muted-foreground hover:text-foreground absolute top-1/2 right-1 h-6 w-6 -translate-y-1/2"
                  >
                    <X size={13} aria-hidden="true" />
                  </Button>
                )}
              </div>
            </div>

            <div
              ref={listRef}
              id={listboxId}
              role="listbox"
              aria-label={t('playground.model')}
              className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain p-1.5"
            >
              {filteredModels.length === 0 ? (
                <div role="status" className="text-muted-foreground px-4 py-6 text-center text-xs">
                  {models.length === 0
                    ? t('settings.modelVisibility.noModels')
                    : t('settings.autoSwitchModels.noModelsFound')}
                </div>
              ) : (
                filteredModels.map((model, index) => {
                  const isSelected = model.id === value;
                  const isActive = model.id === activeModelId;
                  return (
                    <button
                      key={model.id}
                      id={`${listboxId}-option-${index}`}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={isSelected}
                      data-selected={isSelected ? 'true' : undefined}
                      data-active={isActive ? 'true' : undefined}
                      onMouseDown={(event) => {
                        // Keep focus on the search input so click runs before outside-focus dismissal.
                        event.preventDefault();
                      }}
                      onMouseEnter={() => {
                        setHighlightedId(model.id);
                      }}
                      onClick={() => {
                        selectModel(model.id);
                      }}
                      className={cn(
                        'flex w-full cursor-default items-start gap-2.5 rounded-lg px-2.5 py-2 text-xs transition-colors duration-150 ease-out outline-none select-none motion-reduce:transition-none',
                        isSelected && isActive && 'bg-accent text-primary font-medium',
                        isSelected && !isActive && 'bg-info-soft text-primary font-medium',
                        !isSelected && isActive && 'bg-accent text-accent-foreground',
                        !isSelected && !isActive && 'text-popover-foreground',
                      )}
                    >
                      <Cpu
                        size={iconSize}
                        className={cn(
                          'mt-0.5 shrink-0',
                          isSelected ? 'text-primary' : 'text-muted-foreground',
                        )}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1 text-left">
                        <span className="block truncate leading-snug">
                          {model.name || model.id}
                        </span>
                        {model.name && model.name !== model.id && (
                          <span className="text-muted-foreground block truncate font-mono text-[11px] leading-tight font-normal">
                            {model.id}
                          </span>
                        )}
                      </span>
                      {isSelected && (
                        <Check
                          size={14}
                          className="text-primary mt-0.5 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        id={id}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        disabled={disabled}
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
        className={cn(
          'border-input bg-background ring-offset-background focus-visible:ring-ring flex h-9 w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
          triggerClassName,
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          <Cpu size={iconSize} className="text-muted-foreground shrink-0" aria-hidden="true" />
          <span className={cn('truncate', !selectedModel && 'text-muted-foreground')}>
            {triggerLabel}
          </span>
        </span>
        <ChevronDown
          className={cn(
            'h-4 w-4 shrink-0 opacity-50 transition-transform duration-150 ease-out motion-reduce:transition-none',
            isOpen && 'rotate-180',
          )}
          aria-hidden="true"
        />
      </button>
      {popover}
    </>
  );
};

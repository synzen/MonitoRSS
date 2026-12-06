import type { Locator } from "@playwright/test";

export async function findLowContrastContent(container: Locator) {
  return container.evaluate((root) => {
    const parseColor = (value: string): number[] => {
      if (value === "transparent") return [0, 0, 0, 0];
      const components = value.match(/[\d.]+/g)?.map(Number);
      if (!components || components.length < 3) return [0, 0, 0, 0];
      return [components[0], components[1], components[2], components[3] ?? 1];
    };
    const blend = (foreground: number[], background: number[]) => [
      ...[0, 1, 2].map(
        (i) =>
          foreground[i] * foreground[3] + background[i] * (1 - foreground[3]),
      ),
      1,
    ];
    const luminance = (color: number[]) => {
      const [r, g, b] = color.slice(0, 3).map((value) => {
        const channel = value / 255;
        return channel <= 0.04045
          ? channel / 12.92
          : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    return Array.from(root.querySelectorAll("*")).flatMap((element) => {
      const text = Array.from(element.childNodes)
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent?.trim() ?? "")
        .filter(Boolean)
        .join(" ");
      const isIcon = element.tagName.toLowerCase() === "svg";
      const isCapacityBorder = element.matches(
        '[data-scope="radio-group"][data-part="item"] > div[data-state]',
      );
      const bounds = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      if (
        (!text && !isIcon && !isCapacityBorder) ||
        bounds.width < 2 ||
        bounds.height < 2 ||
        style.visibility !== "visible" ||
        style.display === "none"
      )
        return [];
      const layers: number[][] = [];
      let opacity = 1;
      for (
        let current: Element | null = element;
        current;
        current = current.parentElement
      ) {
        const currentStyle = getComputedStyle(current);
        layers.push(parseColor(currentStyle.backgroundColor));
        opacity *= Number(currentStyle.opacity);
      }
      if (opacity === 0) return [];
      const background = layers
        .reverse()
        .reduce((acc, layer) => blend(layer, acc), [0, 0, 0, 1]);
      const foregroundColor = parseColor(
        isCapacityBorder ? style.borderTopColor : style.color,
      );
      foregroundColor[3] *= opacity;
      const foreground = blend(foregroundColor, background);
      const light = Math.max(luminance(foreground), luminance(background));
      const dark = Math.min(luminance(foreground), luminance(background));
      const ratio = (light + 0.05) / (dark + 0.05);
      const fontSize = Number.parseFloat(style.fontSize);
      const fontWeight = Number.parseInt(style.fontWeight, 10);
      const minimum =
        isIcon ||
        isCapacityBorder ||
        fontSize >= 24 ||
        (fontSize >= 18.66 && fontWeight >= 700)
          ? 3
          : 4.5;
      return ratio + 0.001 < minimum
        ? [
            {
              text:
                text || (isCapacityBorder ? "capacity option border" : "icon"),
              ratio: Number(ratio.toFixed(2)),
              minimum,
            },
          ]
        : [];
    });
  });
}

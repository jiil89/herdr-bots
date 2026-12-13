// A picture from a bot chat, shown large over the app: a click on a preview opens it here, faster than the system photo app.
// A click on the picture, Esc or a click beside it closes it; "Open original" still hands it to the system app.

import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, theme, closeOverlay, exec, shared } from "herdr";

const tr = (ko, en) => (shared("bots.lang") === "ko" ? ko : en);

export default class BotImage extends View {
  render() {
    const t = theme();
    const { src = "", path = "", overlay } = props() ?? {};
    const close = () => closeOverlay(overlay);
    const button = (id, label, f) => div().id(id).flex_none().px(10).py(3).rounded(6).cursor_pointer().text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(f).child(label);
    return v_flex().size_full().p(10).gap(8).bg(t.background)
      .child(h_flex().gap(6).items_center().text_size(12.5)
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(path))
        .child(button("open", tr("원본 열기", "Open original"), () => {
          (/^[A-Za-z]:/.test(path) ? exec("explorer.exe", [path.replace(/\//g, "\\")]) : exec("/usr/bin/open", [path])).catch(() => {});
          close();
        }))
        .child(button("close", tr("닫기", "Close"), close)))
      // The picture is placed absolutely so its box is the area left under the header; in flow, a tall picture took its own
      // height and ran past the bottom of the dialog.
      .child(div().id("picture").flex_1().min_h(0).relative().cursor_pointer().on_click(close)
        .child(image(src).absolute().top_0().left_0().size_full()));
  }
}

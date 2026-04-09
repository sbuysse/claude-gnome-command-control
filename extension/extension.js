import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Soup from 'gi://Soup';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

const BACKEND_URL = 'http://127.0.0.1:7777';
const POLL_INTERVAL_SEC = 30;

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');

const CommandControlButton = GObject.registerClass(
class CommandControlButton extends PanelMenu.Button {
  _init(extensionObject) {
    super._init(0.0, 'Command & Control');

    this._extensionObject = extensionObject;
    this._session = new Soup.Session({ timeout: 10 });
    this._unreadCount = 0;
    this._lastSeenResults = {};
    this._pollTimerId = null;

    // Panel box: icon + optional badge
    this._box = new St.BoxLayout({ style_class: 'panel-status-menu-box' });

    this._icon = new St.Icon({
      icon_name: 'utilities-terminal-symbolic',
      style_class: 'system-status-icon',
    });
    this._box.add_child(this._icon);

    this._badge = new St.Label({
      style_class: 'cc-badge',
      text: '',
      y_align: Clutter.ActorAlign.CENTER,
    });
    this._badge.hide();
    this._box.add_child(this._badge);

    this.add_child(this._box);

    // Build dropdown menu
    this._buildMenu();

    // Start polling
    this._poll();
    this._pollTimerId = GLib.timeout_add_seconds(
      GLib.PRIORITY_DEFAULT,
      POLL_INTERVAL_SEC,
      () => {
        this._poll();
        return GLib.SOURCE_CONTINUE;
      }
    );

    // Reset unread on menu open
    this.menu.connect('open-state-changed', (_menu, open) => {
      if (open) {
        this._unreadCount = 0;
        this._badge.hide();
      }
    });
  }

  _buildMenu() {
    // Header
    const headerItem = new PopupMenu.PopupBaseMenuItem({ reactive: false });
    const headerBox = new St.BoxLayout({ style_class: 'cc-header', x_expand: true });
    headerBox.add_child(new St.Label({ text: 'Command & Control', x_expand: true, style: 'font-weight: bold;' }));

    const dashBtn = new St.Button({
      child: new St.Icon({ icon_name: 'preferences-system-symbolic', icon_size: 16 }),
      style_class: 'button',
    });
    dashBtn.connect('clicked', () => {
      this.menu.close();
      Gio.AppInfo.launch_default_for_uri(`${BACKEND_URL}`, null);
    });
    headerBox.add_child(dashBtn);

    headerItem.add_child(headerBox);
    this.menu.addMenuItem(headerItem);

    this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    // Jobs section (placeholder, filled by poll)
    this._jobsSection = new PopupMenu.PopupMenuSection();
    this.menu.addMenuItem(this._jobsSection);

    this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    // Footer: Open Dashboard
    const footerItem = new PopupMenu.PopupMenuItem('Open Dashboard');
    footerItem.connect('activate', () => {
      Gio.AppInfo.launch_default_for_uri(`${BACKEND_URL}`, null);
    });
    this.menu.addMenuItem(footerItem);
  }

  async _fetchJSON(path) {
    const message = Soup.Message.new('GET', `${BACKEND_URL}${path}`);
    const bytes = await this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null);
    if (message.get_status() !== Soup.Status.OK) throw new Error(`HTTP ${message.get_status()}`);
    const text = new TextDecoder().decode(bytes.get_data());
    return JSON.parse(text);
  }

  async _putJSON(path, body) {
    const message = Soup.Message.new('PUT', `${BACKEND_URL}${path}`);
    const bodyStr = JSON.stringify(body);
    message.set_request_body_from_bytes('application/json', new GLib.Bytes(new TextEncoder().encode(bodyStr)));
    await this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null);
  }

  async _poll() {
    try {
      const data = await this._fetchJSON('/api/status');
      this._updateJobsList(data.jobs);
    } catch {
      this._showOffline();
    }
  }

  _updateJobsList(jobs) {
    this._jobsSection.removeAll();

    if (jobs.length === 0) {
      const emptyItem = new PopupMenu.PopupMenuItem('No jobs configured');
      emptyItem.setSensitive(false);
      this._jobsSection.addMenuItem(emptyItem);
      return;
    }

    for (const job of jobs) {
      const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
      const box = new St.BoxLayout({ style_class: 'cc-job-row', x_expand: true });

      // Status dot
      const statusClass = job.lastStatus
        ? `cc-status-${job.lastStatus}`
        : 'cc-status-none';
      const dot = new St.Widget({
        style_class: `cc-status-dot ${statusClass}`,
        y_align: Clutter.ActorAlign.CENTER,
      });
      box.add_child(dot);

      // Name + excerpt column
      const textBox = new St.BoxLayout({ vertical: true, x_expand: true });
      textBox.add_child(new St.Label({ text: job.name }));
      if (job.lastExcerpt) {
        const excerpt = job.lastExcerpt.length > 60
          ? job.lastExcerpt.slice(0, 60) + '...'
          : job.lastExcerpt;
        textBox.add_child(new St.Label({ text: excerpt, style_class: 'cc-excerpt' }));
      }
      box.add_child(textBox);

      // Toggle
      const toggle = new PopupMenu.Switch(job.enabled);
      toggle.connect('notify::state', () => {
        this._putJSON(`/api/jobs/${job.id}`, { enabled: toggle.state }).catch(() => {});
      });
      const toggleBin = new St.Bin({ child: toggle, y_align: Clutter.ActorAlign.CENTER });
      box.add_child(toggleBin);

      item.add_child(box);
      this._jobsSection.addMenuItem(item);

      // Track new results for notifications
      if (job.lastRunAt) {
        const prev = this._lastSeenResults[job.id];
        if (prev && prev !== job.lastRunAt) {
          this._unreadCount++;
          this._showNotification(job.name, job.lastExcerpt ?? 'Completed', job.id);
        }
        this._lastSeenResults[job.id] = job.lastRunAt;
      }
    }

    if (this._unreadCount > 0) {
      this._badge.text = String(this._unreadCount);
      this._badge.show();
    }
  }

  _showOffline() {
    this._jobsSection.removeAll();
    const offlineItem = new PopupMenu.PopupBaseMenuItem({ reactive: false });
    offlineItem.add_child(new St.Label({
      text: 'Backend offline',
      style_class: 'cc-offline',
    }));
    this._jobsSection.addMenuItem(offlineItem);

    const startItem = new PopupMenu.PopupMenuItem('Start Backend');
    startItem.connect('activate', () => {
      try {
        GLib.spawn_command_line_async('systemctl --user start command-control');
      } catch {}
    });
    this._jobsSection.addMenuItem(startItem);
  }

  _showNotification(title, body, jobId) {
    const source = new MessageTray.Source({ title: 'Command & Control' });
    Main.messageTray.add(source);
    const notification = new MessageTray.Notification({
      source,
      title,
      body,
    });
    notification.addAction('Open in Dashboard', () => {
      Gio.AppInfo.launch_default_for_uri(`${BACKEND_URL}/#/job/${jobId}/results`, null);
    });
    source.addNotification(notification);
  }

  destroy() {
    if (this._pollTimerId) {
      GLib.source_remove(this._pollTimerId);
      this._pollTimerId = null;
    }
    this._session = null;
    super.destroy();
  }
});

export default class CommandControlExtension extends Extension {
  enable() {
    this._button = new CommandControlButton(this);
    Main.panel.addToStatusArea('command-control', this._button);
  }

  disable() {
    this._button?.destroy();
    this._button = null;
  }
}

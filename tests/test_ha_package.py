"""Render the Home Assistant push package's payload template with a small mock of HA's
template objects, so a broken template is caught in CI instead of in someone's Home Assistant."""
from __future__ import annotations

import datetime
import json
from pathlib import Path

import jinja2
import yaml

PKG = Path(__file__).resolve().parent.parent / "deploy" / "homeassistant" / "labsight.yaml"
NOW = datetime.datetime(2026, 12, 7, 10, 0, tzinfo=datetime.UTC)


class _State:
    def __init__(self, entity_id: str, state: str, name: str, **attrs):
        self.entity_id, self.state, self.name, self.attributes, self.last_changed = entity_id, state, name, attrs, NOW
        self.domain = entity_id.split(".")[0]


RAW = [
    _State("alarm_control_panel.home_alarm", "disarmed", "Home Alarm"),
    _State("person.oj", "home", "Oj"),
    _State("update.home_assistant_core_update", "on", "Core update", installed_version="2026.12.0",
           latest_version="2026.12.1", title="Home Assistant Core", in_progress=False),
    _State("binary_sensor.front_door", "off", "Front door", device_class="door"),
    _State("binary_sensor.cpu", "on", "CPU", device_class="problem"),
    _State("light.hall", "on", "Hall"),
    _State("sensor.old", "unavailable", "Old"),
    _State("sensor.pace", "unknown", "Pace"),            # no data yet: not broken
    _State("button.restart", "unavailable", "Restart"),  # stateless: never listed
]


class _States:
    def __iter__(self):
        return iter(RAW)

    def __len__(self):
        return len(RAW)

    def __getattr__(self, domain):
        return [s for s in RAW if s.domain == domain]


def test_payload_template_renders_valid_json():
    class Loader(yaml.SafeLoader):
        pass

    Loader.add_constructor("!secret", lambda loader, node: "secret")
    pkg = yaml.load(PKG.read_text(encoding="utf-8"), Loader=Loader)  # noqa: S506 - SafeLoader subclass
    tpl = pkg["rest_command"]["labsight_push"]["payload"]
    env = jinja2.Environment(autoescape=False)  # noqa: S701 - JSON, not HTML
    env.filters["to_json"] = json.dumps

    def state_attr(entity_id, attr):
        return next((s.attributes.get(attr) for s in RAW if s.entity_id == entity_id), None)

    out = json.loads(env.from_string(tpl).render(states=_States(), state_attr=state_attr))
    ids = [e["entity_id"] for e in out["entities"]]
    assert ids == ["alarm_control_panel.home_alarm", "person.oj", "update.home_assistant_core_update",
                   "binary_sensor.front_door"]
    assert out["entity_count"] == len(RAW) and out["lights_on"] == 1 and out["unavailable"] == ["sensor.old"]
    assert out["version"] == "2026.12.0"
    assert pkg["automation"][0]["actions"][0]["action"] == "rest_command.labsight_push"

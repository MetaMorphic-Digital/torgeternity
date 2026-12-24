const fields = foundry.data.fields;

function stepField() {
  return new fields.SchemaField({
    title: new fields.StringField(),
    description: new fields.HTMLField(),
    test1skill: new fields.StringField({ choices: CONFIG.torgeternity.attributeSkills, blank: true }),
    test1dn: new fields.NumberField({ integer: true, required: false }),
    test2skill: new fields.StringField({ choices: CONFIG.torgeternity.attributeSkills, blank: true }),
    test2dn: new fields.NumberField({ integer: true, required: false }),
  });
}

export class DsrModel extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      identifier: new fields.StringField(),
      description: new fields.HTMLField(),
      currentStep: new fields.StringField(),
      numberRounds: new fields.NumberField({ initial: 5, integer: true, required: true, nullable: false }),
      stepA: stepField(),
      stepB: stepField(),
      stepC: stepField(),
      stepD: stepField(),
      success: new fields.HTMLField(),
      failure: new fields.HTMLField(),
    }
  }

  _onUpdate(changed, options, userId) {
    // I wish there was a better way to do this, rather than connecting the model directly to a UI component.
    super._onUpdate(changed, options, userId);
    const tracker = ui.combat;
    const combat = tracker?.viewed;
    if (combat?.dsr === this.parent.uuid) {
      tracker.render({ parts: ['header'] });
    }
  }
}
/**
 * Realistic Demo / Sandbox Dataverse Provider
 * Allows testing all D1-D7, A1-A7, and Universal features even outside a live D365 tenant.
 */

export const DEMO_FORM_CONTEXT = {
  connected: true,
  isDemo: true,
  hasForm: true,
  origin: 'https://org-dev.crm.dynamics.com',
  orgUrl: 'https://org-dev.crm.dynamics.com',
  userId: '11111111-1111-1111-1111-111111111111',
  userName: 'Flávio Silva (Demo)',
  entityName: 'account',
  entityId: 'a1b2c3d4-e5f6-47a8-b9c0-1234567890ab',
  formId: '8448b78f-8f42-454e-8e2a-f8196b0419af',
  formLabel: 'Account (Main Form)',
  formType: 2,
  attributes: [
    { name: 'name', type: 'string', value: 'Contoso Brasil Ltda', requiredLevel: 'required', isDirty: false, label: 'Nome da Conta', isDisabled: false, isVisible: true },
    { name: 'accountnumber', type: 'string', value: 'ACC-2026-0042', requiredLevel: 'none', isDirty: false, label: 'Número da Conta', isDisabled: false, isVisible: true },
    { name: 'creditlimit', type: 'money', value: 150000, requiredLevel: 'none', isDirty: false, label: 'Limite de Crédito', isDisabled: false, isVisible: true },
    { name: 'creditonhold', type: 'boolean', value: false, requiredLevel: 'none', isDirty: false, label: 'Crédito Retido', isDisabled: false, isVisible: true },
    { name: 'telephone1', type: 'string', value: '+55 11 4002-8922', requiredLevel: 'recommended', isDirty: false, label: 'Telefone Principal', isDisabled: false, isVisible: true },
    { name: 'industrycode', type: 'optionset', value: 6, requiredLevel: 'none', isDirty: false, label: 'Setor', isDisabled: false, isVisible: true },
    { name: 'statuscode', type: 'status', value: 1, requiredLevel: 'none', isDirty: false, label: 'Razão do Status', isDisabled: true, isVisible: true },
    { name: 'new_vipscore', type: 'integer', value: 88, requiredLevel: 'none', isDirty: false, label: 'Score VIP (Oculto)', isDisabled: true, isVisible: false }
  ],
  performance: {
    loadTimeMs: 1420,
    tabCount: 4,
    sectionCount: 11,
    controlCount: 46,
    subgridCount: 4,
    webResourceCount: 2,
    tabs: [
      { name: 'SUMMARY_TAB', label: 'Resumo', visible: true, sections: 4 },
      { name: 'DETAILS_TAB', label: 'Detalhes', visible: true, sections: 3 },
      { name: 'BILLING_TAB', label: 'Faturamento', visible: true, sections: 2 },
      { name: 'ADMIN_HIDDEN_TAB', label: 'Auditoria Interna', visible: false, sections: 2 }
    ]
  }
};

export const DEMO_PLUGIN_STEPS = [
  {
    sdkmessageprocessingstepid: 'step-001',
    name: 'Contoso.Plugins.Account.ValidateCreditLimit: Update of account',
    stage: 20, // Pre-Operation
    rank: 1,
    statuscode: 1,
    mode: 0,
    messageName: 'Update',
    entityName: 'account',
    pluginType: 'Contoso.Plugins.Account.ValidateCreditLimit',
    filteringAttributes: 'creditlimit,creditonhold',
    images: [
      { name: 'PreImage', imagetype: 0, attributes: 'creditlimit,creditonhold,name' }
    ]
  },
  {
    sdkmessageprocessingstepid: 'step-002',
    name: 'Contoso.Plugins.Account.SyncErpCustomer: Post-Operation Update of account',
    stage: 40, // Post-Operation
    rank: 1,
    statuscode: 1,
    mode: 0,
    messageName: 'Update',
    entityName: 'account',
    pluginType: 'Contoso.Plugins.Account.SyncErpCustomer',
    filteringAttributes: 'name,accountnumber,telephone1',
    images: [
      { name: 'PreImage', imagetype: 0, attributes: 'name,accountnumber' },
      { name: 'PostImage', imagetype: 1, attributes: 'name,accountnumber,telephone1' }
    ]
  },
  {
    sdkmessageprocessingstepid: 'step-003',
    name: 'Contoso.Plugins.Account.AssignDefaultScore: Pre-Validation Create of account',
    stage: 10, // Pre-Validation
    rank: 1,
    statuscode: 1,
    mode: 0,
    messageName: 'Create',
    entityName: 'account',
    pluginType: 'Contoso.Plugins.Account.AssignDefaultScore',
    filteringAttributes: '',
    images: []
  }
];

export const DEMO_TRACE_LOGS = [
  {
    plugintracelogid: 'trace-9001',
    typename: 'Contoso.Plugins.Account.ValidateCreditLimit',
    messagename: 'Update',
    primaryentity: 'account',
    createdon: '2026-12-20T17:45:12Z',
    depth: 1,
    performanceexecutionduration: 142,
    exceptiondetails: 'System.ServiceModel.FaultException`1[Microsoft.Xrm.Sdk.OrganizationServiceFault]: Limite de crédito excede R$ 500.000 sem aprovação financeira (campo creditlimit).',
    messageblock: 'Entering ValidateCreditLimit.Execute()\nCorrelationId: c48d112a-9910-4b22\nPreImage[creditlimit]=150000\nTarget[creditlimit]=750000\nValidation failed: CreditApprovalRequiredException'
  },
  {
    plugintracelogid: 'trace-9002',
    typename: 'Contoso.Plugins.Account.SyncErpCustomer',
    messagename: 'Update',
    primaryentity: 'account',
    createdon: '2026-12-20T16:12:04Z',
    depth: 2,
    performanceexecutionduration: 385,
    exceptiondetails: '',
    messageblock: 'Entering SyncErpCustomer.Execute()\nPostImage[accountnumber]=ACC-2026-0042\nERP Sync HTTP 200 OK in 310ms'
  }
];

export const DEMO_USERS = [
  { systemuserid: '11111111-1111-1111-1111-111111111111', fullname: 'Flávio Silva', internalemailaddress: 'flavio@contoso.com' },
  { systemuserid: '22222222-2222-2222-2222-222222222222', fullname: 'Ana Costa (Vendas)', internalemailaddress: 'ana.costa@contoso.com' },
  { systemuserid: '33333333-3333-3333-3333-333333333333', fullname: 'Carlos Mendes (Suporte)', internalemailaddress: 'carlos@contoso.com' }
];

export const DEMO_USER_ROLES = {
  '22222222-2222-2222-2222-222222222222': [
    {
      roleid: 'role-salesperson',
      name: 'Salesperson',
      source: 'Direct User Role',
      privileges: {
        account: { Read: 'BusinessUnit', Write: 'User', Create: 'User', Delete: 'None', Append: 'BusinessUnit', AppendTo: 'BusinessUnit', Assign: 'User', Share: 'User' },
        contact: { Read: 'ParentChildBU', Write: 'BusinessUnit', Create: 'BusinessUnit', Delete: 'User', Append: 'BusinessUnit', AppendTo: 'BusinessUnit', Assign: 'User', Share: 'User' },
        opportunity: { Read: 'User', Write: 'User', Create: 'User', Delete: 'None', Append: 'User', AppendTo: 'User', Assign: 'None', Share: 'None' }
      }
    },
    {
      roleid: 'role-team-b2b',
      name: 'B2B Account Readers (Team)',
      source: 'Team: Equipe Vendas Enterprise',
      privileges: {
        account: { Read: 'Organization', Write: 'None', Create: 'None', Delete: 'None', Append: 'None', AppendTo: 'None', Assign: 'None', Share: 'None' }
      }
    }
  ],
  '33333333-3333-3333-3333-333333333333': [
    {
      roleid: 'role-csr',
      name: 'Customer Service Representative',
      source: 'Direct User Role',
      privileges: {
        account: { Read: 'ParentChildBU', Write: 'None', Create: 'None', Delete: 'None', Append: 'BusinessUnit', AppendTo: 'BusinessUnit', Assign: 'None', Share: 'None' },
        incident: { Read: 'Organization', Write: 'BusinessUnit', Create: 'Organization', Delete: 'None', Append: 'Organization', AppendTo: 'Organization', Assign: 'BusinessUnit', Share: 'BusinessUnit' }
      }
    }
  ]
};

export const DEMO_SOLUTION_LAYERS = [
  {
    order: 1,
    msdyn_name: 'System',
    msdyn_solutionname: 'System',
    msdyn_publishername: 'MicrosoftCorporation',
    isManaged: true,
    changes: 'Definição base do atributo creditlimit (Money, Min: 0, Max: 1000000000)'
  },
  {
    order: 2,
    msdyn_name: 'ContosoCore',
    msdyn_solutionname: 'ContosoCore',
    msdyn_publishername: 'Contoso',
    isManaged: true,
    changes: 'DisplayName alterado para "Limite de Crédito"; RequiredLevel: None'
  },
  {
    order: 3,
    msdyn_name: 'Active',
    msdyn_solutionname: 'Active',
    msdyn_publishername: 'DefaultPublisher',
    isManaged: false,
    changes: 'CAMADA NÃO GERENCIADA: MaxValue alterado manualmente para 500000 no formulário Account Main'
  }
];

export const DEMO_BUSINESS_RULES = [
  {
    workflowid: 'br-001',
    name: 'Validar Limite de Crédito VIP',
    primaryentity: 'account',
    category: 2,
    statecode: 1,
    referencedFields: ['creditlimit', 'creditonhold', 'new_vipscore'],
    referencedForms: ['Account (Main Form)', 'Account Quick Create', 'Portal Account Form'],
    referencedViews: ['Contas Ativas', 'Contas VIP']
  },
  {
    workflowid: 'br-002',
    name: 'Obrigar Telefone para Contas B2B',
    primaryentity: 'account',
    category: 2,
    statecode: 1,
    referencedFields: ['telephone1', 'industrycode'],
    referencedForms: ['Account (Main Form)', 'Account for Interactive experience'],
    referencedViews: ['Minhas Contas Ativas']
  }
];

export const DEMO_AUDITS = [
  {
    auditid: 'aud-1',
    createdon: '2026-12-20T16:40:00Z',
    actionName: 'Update',
    useridName: 'Ana Costa',
    changedFields: [
      { field: 'creditlimit', oldValue: '100000', newValue: '150000' },
      { field: 'telephone1', oldValue: '+55 11 3333-0000', newValue: '+55 11 4002-8922' }
    ]
  },
  {
    auditid: 'aud-2',
    createdon: '2026-12-18T10:15:22Z',
    actionName: 'Create',
    useridName: 'Flávio Silva',
    changedFields: [
      { field: 'name', oldValue: '(vazio)', newValue: 'Contoso Brasil Ltda' },
      { field: 'accountnumber', oldValue: '(vazio)', newValue: 'ACC-2026-0042' }
    ]
  }
];

export const DEMO_METADATA_ENV_A = {
  entity: 'account',
  attributes: [
    { logicalName: 'name', displayName: 'Nome da Conta', type: 'String', requiredLevel: 'ApplicationRequired', events: ['OnChange: Contoso.Account.onNameChange'] },
    { logicalName: 'creditlimit', displayName: 'Limite de Crédito', type: 'Money', requiredLevel: 'None', events: ['OnChange: Contoso.Account.onCreditLimitChange'] },
    { logicalName: 'telephone1', displayName: 'Telefone Principal', type: 'String', requiredLevel: 'Recommended', events: [] },
    { logicalName: 'new_vipscore', displayName: 'Score VIP', type: 'Integer', requiredLevel: 'None', events: ['OnChange: Contoso.Account.recalcTier'] }
  ]
};

export const DEMO_METADATA_ENV_B = {
  entity: 'account',
  attributes: [
    { logicalName: 'name', displayName: 'Account Name', type: 'String', requiredLevel: 'ApplicationRequired', events: ['OnChange: Contoso.Account.onNameChange'] },
    { logicalName: 'creditlimit', displayName: 'Limite de Crédito', type: 'Money', requiredLevel: 'Recommended', events: [] },
    { logicalName: 'telephone1', displayName: 'Telefone Principal', type: 'String', requiredLevel: 'None', events: [] },
    { logicalName: 'new_erpsyncstatus', displayName: 'Status Sync ERP', type: 'Picklist', requiredLevel: 'None', events: [] }
  ]
};

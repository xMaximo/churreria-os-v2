# Churrería OS 2.0

PDV instalável para Android e iPhone com duas unidades, **Cachoeira e Ingleses**. A primeira configuração provisiona um caixa por unidade. A interface usa português do Brasil, os valores são calculados em centavos e o dia de caixa segue o horário de São Paulo.

## Executar e testar

Use Node.js 22 ou superior. Instale os navegadores apenas para rodar a suíte de integração.

```sh
npm ci
npm test
npx playwright install --with-deps chromium webkit
TEST_WEBKIT=1 npm run test:integration
```

O teste integrado inicia o emulador de Firebase Authentication, um Worker local e um D1 descartável. Para experimentar o caixa, rode `npm run demo` e abra `http://127.0.0.1:8787` no computador que executa o servidor. A conta `admin@churreria.test` com senha `Demo-Churros-2026!` funciona apenas no emulador. As vendas desse ambiente são descartadas ao encerrá-lo.

## Ativação de produção

1. Em um projeto Firebase **Spark** dedicado à versão 2, habilite Authentication por e-mail e senha, registre um aplicativo web e crie a primeira conta administrativa em **Authentication → Usuários**. Copie o UID dessa conta e os campos públicos `projectId`, `apiKey` e `appId` do aplicativo.
2. Autentique o Wrangler na conta Cloudflare que hospedará a versão 2, usando `npx wrangler login`. Caso use uma identidade de CI, disponibilize a autorização Cloudflare no armazenamento de segredos desse ambiente. A implantação cria ou usa o D1 dedicado `churreria-os-v2`, registra as duas unidades, provisiona a conta inicial e publica o Worker com sua tarefa diária. A criação solicita o leste da América do Norte como localização preferencial para o D1. A conta mantém o fuso de São Paulo para os relatórios.

```sh
export FIREBASE_PROJECT_ID="ID_DO_PROJETO_V2"
export FIREBASE_API_KEY="CHAVE_WEB_PUBLICA"
export FIREBASE_APP_ID="ID_WEB_PUBLICO"
export ADMIN_UID="UID_DA_CONTA_EXISTENTE_NO_FIREBASE"
export ADMIN_EMAIL="EMAIL_DA_CONTA_EXISTENTE"
npm run deploy
```

3. Em **Authentication → Settings → Authorized domains**, adicione o domínio do Worker. No Firestore Standard, publique `firestore.rules` no banco padrão do projeto dedicado. Se estiver configurando outro projeto da versão 2, ajuste o UID autorizado nas regras para a conta administrativa desse projeto. Configure `POS_PIN_SECRET` como segredo do Worker com pelo menos 32 bytes aleatórios codificados em base64. Guarde o mesmo segredo entre implantações para manter os PINs existentes válidos.
4. Entre com **Entrar com e-mail** e a conta administrativa. Em **Equipe**, cadastre cada operador por nome, sobrenome e unidade, gere um PIN e repasse-o em particular. O Firestore recebe o perfil. O Worker usa o identificador do operador para atribuir o turno e restringe o acesso à unidade selecionada. Cada loja começa com estoque zero. Confira preços e conte o estoque no caixa antes de receber vendas.
5. Instale a PWA antes de abrir o primeiro turno. No Chrome do Android, use **Instalar app**. No Safari do iPhone, use **Compartilhar → Adicionar à Tela de Início**. Teste a abertura, uma venda offline e o fechamento no aparelho definitivo. Para trocar de aparelho, sincronize o fechamento e desvincule o caixa no painel.

## Operação e integridade

- O primeiro acesso, a abertura do turno e o painel administrativo exigem conexão. Num turno aberto, carrinho, vendas, estoque, suprimentos, sangrias, estornos e solicitação de fechamento são gravados em IndexedDB. A tela confirma uma operação depois da conclusão da transação local.
- A operação mantém seu identificador e sua sequência ao reenviar. O Worker autentica a conta do Firebase, verifica unidade, turno e catálogo, e usa transações D1 com verificação de concorrência e sequência única. Para cada venda, o lançamento, o estado do turno e os totais diários são gravados juntos.
- O fechamento registra dinheiro esperado, contagem, diferença e justificativa. As operações pendentes são processadas antes do fechamento. O turno pertence ao dia em que foi aberto, inclusive se terminar depois da meia-noite.
- O Worker publica o relatório do dia anterior às 06h20 UTC, correspondentes a 03h20 em São Paulo no fuso atual. Operações tardias revisam o relatório. A administração pode consultar turnos e operações e exportar os totais em CSV.
- A fila retoma após a reconexão quando o aplicativo está aberto. Se houver bloqueio, preserve o aparelho e exporte as operações pendentes por um canal interno autorizado. Limpar o armazenamento do navegador ou perder o aparelho antes da sincronização pode eliminar a única cópia local de uma venda.
- Pix, dinheiro e cartão são registros de recebimentos feitos fora do aplicativo. Cada estorno registra o motivo, o operador, o lançamento original e a devolução opcional ao estoque.

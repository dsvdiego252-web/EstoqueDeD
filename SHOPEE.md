# D&D · Vendas pendentes da Shopee

Esta ramificação está em validação. A loja permanece no sistema publicado até a preparação do ambiente, o teste com a conta de testes da Shopee e a decisão de publicar. Nenhuma configuração de produção é aplicada pelo repositório sozinho.

## Como operar

1. Entre com a conta do estoque cadastrada no Firebase. Abra **Vendas pendentes → Conectar Shopee** e autorize a loja no navegador em que iniciou a conexão.
2. A fila considera pedidos pagos a partir da primeira autorização. A data da venda segue o pagamento no horário de São Paulo. A conexão posterior da mesma loja preserva o início original. Não há importação retroativa automática.
3. Na primeira venda de uma variação, selecione a peça cadastrada, informe a estampa e use **Salvar vínculo**. O vínculo usa os identificadores do anúncio e da variação. Anúncios diferentes podem usar a mesma peça. Se ela ainda não existe, registre sua primeira entrada. Cada unidade da variação representa uma peça, sem decomposição automática de kits.
4. Com saldo insuficiente, **Lançar entrada** sugere a quantidade que falta e traz o último custo e fornecedor. Confira os dados reais. Registrar a entrada não aceita o pedido. Se faltam várias peças, repita a operação até regularizar todas.
5. Cliente e UF são opcionais e manuais. O acesso aos dados pessoais da Shopee permanece desligado. Confira também os descontos antes do aceite. A importação usa o preço original e o preço descontado de cada item. Taxas são estimativas pela regra existente. Cupons adicionais, frete e repasses reais não são conciliados.
6. **Aceitar venda** consulta o status novamente e grava todos os itens junto com a decisão em uma transação. Sem conexão não há aceite. Se a rede cair, confira o histórico antes de repetir. **Já lancei manualmente** dispensa o pedido sem dar baixa. Use somente depois de conferir o histórico.
7. O cancelamento confirmado antes do aceite tira o pedido da fila. O status IN_CANCEL suspende o aceite. Após o aceite, cancelamentos e status de devolução detectados viram avisos. Confira o histórico, registre cada devolução cabível na aba existente e marque o aviso como conferido. Fechar um aviso não movimenta o saldo. Não há estorno, reembolso ou alteração automática de pedidos na Shopee.

## Antes de publicar

- Guarde um backup JSON do controle atual, confira os totais e verifique o tamanho do documento de estoque. O formato atual continua concentrando as vendas em um documento do Firestore, sujeito ao limite de 1 MiB. Uma gravação recusada não deve resultar em pedido aceito.
- O projeto usa Node 22, Vercel Functions e Firebase Admin. Configure o provedor de e-mail e senha do Firebase Authentication e um operador. O acesso ao estoque nesta versão exige login e conexão mesmo após instalar o atalho. Verifique quem precisa de acesso antes da transição.
- O arquivo firestore.rules é um modelo para revisão. Substitua o marcador pelo UID autorizado e confira se há outras regras no projeto. Não publique o modelo às cegas. Para os testes, mantenha o acesso do sistema antigo e restrinja a coleção integracoes e o documento estoque/testeShopee ao fluxo novo. Remova permissões públicas que também alcancem os dados da integração. As regras permissivas do Firestore são cumulativas. Não armazene tokens até verificar que o acesso direto está bloqueado.
- Na virada, feche as instâncias do app antigo, confira o backup e publique o cliente com as regras de revisão e login de forma coordenada. Atualize atalhos e abas antes de voltar a lançar. Um cliente antigo não deve gravar sobre a revisão nova. A regra só permite salvar a próxima revisão do estoque. Após conflito, recarregue e confira o estado mais recente antes de refazer um lançamento.
- Nunca exponha a conta de serviço, a senha do operador, tokens ou a Partner Key no HTML, em tickets, no Git ou nas imagens para análise.

### Validar o login antes da Shopee

1. Confira no Firebase se o usuário de teste pertence ao projeto dd-personalizacoes. Restrinja o documento de teste ao UID escolhido e remova acessos públicos que atinjam a fila e os documentos de teste. Valide as regras antes de salvar dados.
2. Exclusivamente em Preview, na ramificação codex/shopee-pendentes, configure ESTOQUE_SOMENTE=1, ESTOQUE_UID, SHOPEE_MODE=sandbox e SHOPEE_ORIGIN com o domínio HTTPS da prévia. Atualize a implantação de teste.
3. Entre na prévia com o usuário autorizado. Confira o aviso de estoque separado e use somente dados fictícios. O servidor valida o ID token pelo projeto e UID sem chave administrativa. Nesta etapa, a verificação não consulta revogações do Firebase e o acesso aos documentos depende das regras do Firestore. Todos os comandos e callbacks da Shopee ficam bloqueados.
4. Para testar a integração, remova ESTOQUE_SOMENTE, configure os demais campos da tabela e implante novamente a prévia. O modo de login isolado é recusado em produção.

### Variáveis no servidor da Vercel

| Variável | Valor esperado |
| --- | --- |
| SHOPEE_MODE | sandbox para testes ou live somente em produção |
| SHOPEE_ORIGIN | Origem HTTPS exata do aplicativo, sem barra final, cadastrada na Shopee |
| SHOPEE_PARTNER_ID, SHOPEE_PARTNER_KEY | Par de credenciais da aplicação do ambiente escolhido |
| SHOPEE_SHOP_ID | ID numérico da loja do ambiente escolhido |
| FIREBASE_ADMIN_JSON | JSON da conta de serviço com privilégios mínimos para Firestore e verificação de usuário no projeto dd-personalizacoes |
| ESTOQUE_UID | Mesmo UID usado nas regras do Firestore |
| TOKEN_KEY | 32 bytes aleatórios em 64 caracteres hexadecimais para cifrar os tokens. Use uma chave independente por ambiente |
| CRON_SECRET | Segredo aleatório da chamada agendada da Vercel |

Separe as variáveis de teste e produção. Não ofereça segredos de produção a builds de ramificações. Use uma origem de teste estável, aprovada no domínio de teste da Shopee. A origem de produção prevista é https://estoque-ded.vercel.app. O servidor recusa live fora de VERCEL_ENV=production. O estoque de teste usa estoque/testeShopee e o real usa estoque/dados. Não copie a base de clientes para o teste. Use dados fictícios.

### Autorização e recebimento

- O botão gera um endereço de autorização v2. O retorno usa /api/shopee?action=callback com um estado aleatório de uso único por dez minutos. A sessão valida o navegador e a loja. Autorizar de novo exige começar pelo botão do sistema.
- Em Push Mechanism, cadastre a origem seguida de /api/shopee?action=push e habilite o evento de status de pedidos. A URL tem que coincidir com a usada para verificar a assinatura. O evento serve para buscar o detalhe oficial. Falha no recebimento pode ser recuperada pela sincronização.
- Quando há conexão, o app consulta a fila a cada minuto enquanto visível e busca atualizações de pedidos a cada três minutos. O agendamento de produção consulta diariamente às 10h15 UTC. O botão Sincronizar continua da última página concluída. Página e período são limitados para caber na execução do servidor. Em caso de acúmulo, continue até concluir a consulta.
- A fila e os vínculos estão em integracoes, separados por ambiente, aplicativo e loja. O backup JSON do estoque não inclui essa coleção. Planeje backup do Firestore antes de qualquer migração. Para pausar, suspenda o push e o agendamento e revogue a autorização da loja. Não restaure um backup antigo sobre vendas novas.

## Validação

Execute npm test para os testes de regras e da API com dados fictícios. Para a interface, use node tests/interface.cjs com Playwright e Chrome disponíveis. A suíte intercepta as conexões de rede. Os testes locais não usam a conta da loja, Firebase real ou o serviço da Vercel.

Antes da produção valide no ambiente de testes da Shopee e em um ambiente protegido da Vercel. Confira autenticação, permissões do Firestore, redirecionamento, assinatura dos eventos, criação e atualização de pedido, renovação de tokens, tentativas simultâneas em dois aparelhos e saldo antes e depois do aceite. Confirme que o ambiente de testes não grava em estoque/dados. Em produção confira num pedido controlado o preço final e a autorização antes de depender da sincronização.

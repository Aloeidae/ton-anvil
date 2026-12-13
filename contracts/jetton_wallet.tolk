tolk 1.5

const ERR_UNAUTHORIZED = 705;
const ERR_INSUFFICIENT_BALANCE = 706;
const ERR_UNKNOWN_OP = 0xffff;

struct JettonWalletStorage {
    balance: coins
    ownerAddress: address
    minterAddress: address
    walletCode: cell
}

fun JettonWalletStorage.load(): JettonWalletStorage {
    return JettonWalletStorage.fromCell(contract.getData());
}

fun JettonWalletStorage.save(self) {
    contract.setData(self.toCell());
}

fun calcWalletStateInit(ownerAddress: address, minterAddress: address, walletCode: cell): ContractState {
    val initData: JettonWalletStorage = {
        balance: 0,
        ownerAddress,
        minterAddress,
        walletCode,
    };
    return {
        code: walletCode,
        data: initData.toCell(),
    };
}

@overflow1023_policy("suppress")
struct (0x0f8a7ea5) JettonTransfer {
    queryId: uint64
    amount: coins
    destination: address
    responseDestination: any_address
    customPayload: cell?
    forwardTonAmount: coins
    forwardPayload: RemainingBitsAndRefs
}

@overflow1023_policy("suppress")
struct (0x178d4519) JettonInternalTransfer {
    queryId: uint64
    amount: coins
    fromAddress: address
    responseDestination: any_address
    forwardTonAmount: coins
    forwardPayload: RemainingBitsAndRefs
}

@overflow1023_policy("suppress")
struct (0x7362d09c) JettonTransferNotification {
    queryId: uint64
    amount: coins
    senderAddress: address
    forwardPayload: RemainingBitsAndRefs
}

@overflow1023_policy("suppress")
struct (0x595f07bc) JettonBurn {
    queryId: uint64
    amount: coins
    responseDestination: any_address
    customPayload: cell?
}

@overflow1023_policy("suppress")
struct (0x7bdd97de) JettonBurnNotification {
    queryId: uint64
    amount: coins
    senderAddress: address
    responseDestination: any_address
}

struct (0xd53276db) Excesses {
    queryId: uint64
}

type WalletMessage =
    | JettonTransfer
    | JettonInternalTransfer
    | JettonBurn;

fun onBouncedMessage(in: InMessageBounced) {
    in.bouncedBody.skipBouncedPrefix();
    val op = in.bouncedBody.loadUint(32);
    if (op == 0x178d4519 || op == 0x7bdd97de) {
        in.bouncedBody.skipBits(64);
        val amount = in.bouncedBody.loadCoins();
        var st = JettonWalletStorage.load();
        st.balance += amount;
        st.save();
    }
}

fun onInternalMessage(in: InMessage) {
    if (in.body.isEmpty()) {
        return;
    }
    val msg = lazy WalletMessage.fromSlice(in.body);
    match (msg) {
        JettonTransfer => {
            var st = JettonWalletStorage.load();
            assert (in.senderAddress == st.ownerAddress) throw ERR_UNAUTHORIZED;
            assert (st.balance >= msg.amount) throw ERR_INSUFFICIENT_BALANCE;

            st.balance -= msg.amount;
            st.save();

            val destState = calcWalletStateInit(msg.destination, st.minterAddress, st.walletCode);
            val outMsg = createMessage({
                bounce: BounceMode.Only256BitsOfBody,
                value: 0,
                dest: { stateInit: destState },
                body: JettonInternalTransfer {
                    queryId: msg.queryId,
                    amount: msg.amount,
                    fromAddress: st.ownerAddress,
                    responseDestination: msg.responseDestination,
                    forwardTonAmount: msg.forwardTonAmount,
                    forwardPayload: msg.forwardPayload,
                },
            });
            outMsg.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE);
        }
        JettonInternalTransfer => {
            var st = JettonWalletStorage.load();
            if (in.senderAddress != st.minterAddress) {
                val expectedSrc: AutoDeployAddress = {
                    stateInit: calcWalletStateInit(msg.fromAddress, st.minterAddress, st.walletCode),
                };
                assert (expectedSrc.addressMatches(in.senderAddress)) throw ERR_UNAUTHORIZED;
            }

            st.balance += msg.amount;
            st.save();

            if (msg.forwardTonAmount > 0) {
                val notifyMsg = createMessage({
                    bounce: BounceMode.NoBounce,
                    value: msg.forwardTonAmount,
                    dest: st.ownerAddress,
                    body: JettonTransferNotification {
                        queryId: msg.queryId,
                        amount: msg.amount,
                        senderAddress: msg.fromAddress,
                        forwardPayload: msg.forwardPayload,
                    },
                });
                notifyMsg.send(SEND_MODE_PAY_FEES_SEPARATELY);
            }

            if (!msg.responseDestination.isNone()) {
                val excessMsg = createMessage({
                    bounce: BounceMode.NoBounce,
                    value: 0,
                    dest: msg.responseDestination as address,
                    body: Excesses { queryId: msg.queryId },
                });
                excessMsg.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_IGNORE_ERRORS);
            }
        }
        JettonBurn => {
            var st = JettonWalletStorage.load();
            assert (in.senderAddress == st.ownerAddress) throw ERR_UNAUTHORIZED;
            assert (st.balance >= msg.amount) throw ERR_INSUFFICIENT_BALANCE;

            st.balance -= msg.amount;
            st.save();

            val burnMsg = createMessage({
                bounce: BounceMode.Only256BitsOfBody,
                value: 0,
                dest: st.minterAddress,
                body: JettonBurnNotification {
                    queryId: msg.queryId,
                    amount: msg.amount,
                    senderAddress: st.ownerAddress,
                    responseDestination: msg.responseDestination,
                },
            });
            burnMsg.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE);
        }
        else => {
            throw ERR_UNKNOWN_OP;
        }
    }
}

get fun get_wallet_data(): (coins, address, address, cell) {
    val st = JettonWalletStorage.load();
    return (st.balance, st.ownerAddress, st.minterAddress, st.walletCode);
}

tolk 1.5

const ERR_UNAUTHORIZED = 73;
const ERR_UNKNOWN_OP = 0xffff;

struct JettonMinterStorage {
    totalSupply: coins
    adminAddress: address
    content: cell
    walletCode: cell
}

struct JettonWalletInitData {
    balance: coins
    ownerAddress: address
    minterAddress: address
    walletCode: cell
}

fun JettonMinterStorage.load(): JettonMinterStorage {
    return JettonMinterStorage.fromCell(contract.getData());
}

fun JettonMinterStorage.save(self) {
    contract.setData(self.toCell());
}

fun calcWalletDeploy(ownerAddress: address, minterAddress: address, walletCode: cell): AutoDeployAddress {
    val initData: JettonWalletInitData = {
        balance: 0,
        ownerAddress,
        minterAddress,
        walletCode,
    };
    return {
        stateInit: {
            code: walletCode,
            data: initData.toCell(),
        },
    };
}

@overflow1023_policy("suppress")
struct (0x00000015) MintJetton {
    queryId: uint64
    toAddress: address
    tonAmount: coins
    jettonAmount: coins
    responseDestination: any_address
    forwardTonAmount: coins
}

@overflow1023_policy("suppress")
struct (0x178d4519) JettonInternalTransfer {
    queryId: uint64
    amount: coins
    fromAddress: address
    responseDestination: any_address
    forwardTonAmount: coins
    forwardPayload: uint1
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

type MinterMessage =
    | MintJetton
    | JettonBurnNotification;

fun onInternalMessage(in: InMessage) {
    if (in.body.isEmpty()) {
        return;
    }
    val msg = lazy MinterMessage.fromSlice(in.body);
    match (msg) {
        MintJetton => {
            var st = JettonMinterStorage.load();
            assert (in.senderAddress == st.adminAddress) throw ERR_UNAUTHORIZED;

            st.totalSupply += msg.jettonAmount;
            st.save();

            val dest = calcWalletDeploy(msg.toAddress, contract.getAddress(), st.walletCode);
            val mintMsg = createMessage({
                bounce: BounceMode.Only256BitsOfBody,
                value: msg.tonAmount,
                dest,
                body: JettonInternalTransfer {
                    queryId: msg.queryId,
                    amount: msg.jettonAmount,
                    fromAddress: contract.getAddress(),
                    responseDestination: msg.responseDestination,
                    forwardTonAmount: msg.forwardTonAmount,
                    forwardPayload: 0,
                },
            });
            mintMsg.send(SEND_MODE_PAY_FEES_SEPARATELY);
        }
        JettonBurnNotification => {
            var st = JettonMinterStorage.load();
            val expectedSrc = calcWalletDeploy(msg.senderAddress, contract.getAddress(), st.walletCode);
            assert (expectedSrc.addressMatches(in.senderAddress)) throw ERR_UNAUTHORIZED;

            st.totalSupply -= msg.amount;
            st.save();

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
        else => {
            throw ERR_UNKNOWN_OP;
        }
    }
}

get fun get_jetton_data(): (coins, bool, address, cell, cell) {
    val st = JettonMinterStorage.load();
    return (st.totalSupply, true, st.adminAddress, st.content, st.walletCode);
}

get fun get_wallet_address(ownerAddress: address): address {
    val st = JettonMinterStorage.load();
    val deploy = calcWalletDeploy(ownerAddress, contract.getAddress(), st.walletCode);
    return address.fromValidBuilder(deploy.buildAddress());
}

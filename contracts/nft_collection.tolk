tolk 1.5

const ERR_UNAUTHORIZED = 401;
const ERR_UNKNOWN_OP = 0xffff;

struct NftCollectionStorage {
    ownerAddress: address
    nextItemIndex: uint64
    content: cell
    nftItemCode: cell
}

struct NftItemInitData {
    index: uint64
    collectionAddress: address
}

fun NftCollectionStorage.load(): NftCollectionStorage {
    return NftCollectionStorage.fromCell(contract.getData());
}

fun NftCollectionStorage.save(self) {
    contract.setData(self.toCell());
}

fun calcNftItemDeploy(index: uint64, collectionAddress: address, nftItemCode: cell): AutoDeployAddress {
    val initData: NftItemInitData = {
        index,
        collectionAddress,
    };
    return {
        stateInit: {
            code: nftItemCode,
            data: initData.toCell(),
        },
    };
}

struct (0x00000001) MintNft {
    queryId: uint64
    itemIndex: uint64
    amount: coins
    ownerAddress: address
    itemContent: cell
}

fun onInternalMessage(in: InMessage) {
    if (in.body.isEmpty()) {
        return;
    }
    val msg = lazy MintNft.fromSlice(in.body);
    var st = NftCollectionStorage.load();
    assert (in.senderAddress == st.ownerAddress) throw ERR_UNAUTHORIZED;

    val dest = calcNftItemDeploy(msg.itemIndex, contract.getAddress(), st.nftItemCode);
    val deployMsg = createMessage({
        bounce: BounceMode.NoBounce,
        value: msg.amount,
        dest,
        body: (msg.ownerAddress, msg.itemContent),
    });
    deployMsg.send(SEND_MODE_PAY_FEES_SEPARATELY);

    if (msg.itemIndex >= st.nextItemIndex) {
        st.nextItemIndex = msg.itemIndex + 1;
        st.save();
    }
}

get fun get_collection_data(): (uint64, cell, address) {
    val st = NftCollectionStorage.load();
    return (st.nextItemIndex, st.content, st.ownerAddress);
}

get fun get_nft_address_by_index(index: uint64): address {
    val st = NftCollectionStorage.load();
    val deploy = calcNftItemDeploy(index, contract.getAddress(), st.nftItemCode);
    return address.fromValidBuilder(deploy.buildAddress());
}

get fun get_nft_content(index: uint64, individualContent: cell): cell {
    return individualContent;
}
